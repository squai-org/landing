import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/server/index';
import { invoicePolling } from '../../src/config/dian';
import {
  APPROVED_SALE_BODY,
  APPROVED_SALE_SIGNATURE,
  TEST_IDENTITY_KEY,
  TEST_SECRET_KEY,
  VOID_APPROVED_BODY,
  VOID_APPROVED_SIGNATURE,
} from '../fixtures/bold';
import { TEST_CERTIFICATE_PEM } from '../fixtures/dian-certificate';
import { loggedEvents } from '../fixtures/events';

const HAB_URL = 'https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc';
const WCF_NS = 'http://wcf.dian.colombia';
const HOUR_MS = 60 * 60 * 1000;

const DIAN_CONFIG = JSON.stringify({
  url: HAB_URL,
  softwareId: 'software-de-prueba',
  testSetId: '11111111-2222-3333-4444-555555555555',
  issuerAddress: 'Calle Falsa 123',
  resolution: {
    number: '18760000001',
    prefix: 'SETP',
    from: 990000000,
    to: 995000000,
    validFrom: '2019-01-19',
    validTo: '2030-01-19',
    technicalKey: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
  },
});

const bindings = {
  ...env,
  BOLD_IDENTITY_KEY: TEST_IDENTITY_KEY,
  BOLD_SECRET_KEY: TEST_SECRET_KEY,
  DIAN_SOFTWARE_PIN: 'pin-secreto-75315',
  DIAN_CERTIFICATE: TEST_CERTIFICATE_PEM,
  DIAN_CONFIG,
};

type DianState = 'accepted' | 'rejected' | 'processing';

const envelope = (method: string, inner: string) =>
  `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><${method}Response xmlns="${WCF_NS}"><${method}Result xmlns:b="http://schemas.datacontract.org/2004/07/DianResponse" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">${inner}</${method}Result></${method}Response></s:Body></s:Envelope>`;

const dianResponse = (state: DianState) => {
  const [isValid, code, errors] =
    state === 'accepted'
      ? ['true', '00', []]
      : state === 'rejected'
        ? ['false', '99', ['Regla: FAD06, Rechazo: Valor del CUFE no está calculado correctamente.']]
        : ['false', '', []];
  return `<b:ErrorMessage xmlns:c="http://schemas.microsoft.com/2003/10/Serialization/Arrays">${errors.map((error) => `<c:string>${error}</c:string>`).join('')}</b:ErrorMessage><b:IsValid>${isValid}</b:IsValid><b:StatusCode>${code}</b:StatusCode><b:StatusDescription>-</b:StatusDescription><b:XmlBase64Bytes>PD94bWwg</b:XmlBase64Bytes><b:XmlDocumentKey>cufe</b:XmlDocumentKey>`;
};

interface Dian {
  down: boolean;
  zipState: DianState;
  statusByCufe: DianState;
  calls: { method: string; body: string }[];
}

const soapMethod = (init: RequestInit | undefined) =>
  /action="[^"]*\/(\w+)"/.exec(new Headers(init?.headers).get('content-type') ?? '')?.[1] ?? '';

const mockDian = (initial: Partial<Omit<Dian, 'calls'>> = {}): Dian => {
  const dian: Dian = { down: false, zipState: 'accepted', statusByCufe: 'processing', calls: [], ...initial };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === HAB_URL) {
      const method = soapMethod(init);
      dian.calls.push({ method, body: String(init?.body) });
      if (dian.down) return new Response('Servicio no disponible', { status: 503 });
      if (method === 'SendTestSetAsync') {
        return new Response(envelope(method, `<b:ErrorMessageList i:nil="true"/><b:ZipKey>zip-key-${dian.calls.length}</b:ZipKey>`));
      }
      if (method === 'GetStatusZip') return new Response(envelope(method, `<b:DianResponse>${dianResponse(dian.zipState)}</b:DianResponse>`));
      if (method === 'GetStatus') return new Response(envelope(method, dianResponse(dian.statusByCufe)));
      throw new Error(`Metodo DIAN inesperado: ${method}`);
    }
    if (url.startsWith('https://api.brevo.com')) return new Response('{}', { status: 201 });
    throw new Error(`Peticion inesperada: ${url}`);
  });
  return dian;
};

const postWebhook = async (body: string, signature: string) => {
  const ctx = createExecutionContext();
  const res = await worker.request(
    'https://squai.io/api/checkout/webhook',
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bold-signature': signature }, body },
    bindings,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
};

const runCron = async (scheduledTime: Date) => {
  const ctx = createExecutionContext();
  await worker.scheduled(createScheduledController({ scheduledTime, cron: '*/5 * * * *' }), bindings, ctx);
  await waitOnExecutionContext(ctx);
};

const later = (hours: number) => new Date(Date.now() + hours * HOUR_MS);

const documents = async () =>
  (
    await env.DB.prepare(
      'SELECT order_id, kind, prefix, number, cufe, status, track_id, attempts, issued_at FROM electronic_documents ORDER BY id',
    ).all<Record<string, unknown>>()
  ).results;

const alerts = (spy: { mock: { calls: unknown[][] } }) =>
  loggedEvents(spy).filter((event) => event.event === 'invoice.alert');

const sentMethods = (dian: Dian) => dian.calls.map((call) => call.method);

const pollingDefaults = { ...invoicePolling };
beforeAll(() => {
  invoicePolling.intervalMs = 0;
});
afterAll(() => {
  Object.assign(invoicePolling, pollingDefaults);
});

beforeEach(async () => {
  await env.DB.exec('DELETE FROM electronic_documents');
  await env.DB.exec('DELETE FROM document_sequences');
  await env.DB.exec('DELETE FROM email_messages');
  await env.DB.exec('DELETE FROM bold_transactions');
  await env.DB.exec('DELETE FROM orders');
  await env.DB.exec('DELETE FROM customers');
  const customer = await env.DB.prepare(
    `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
     VALUES ('ana@empresa.co', 'Ana Maria Rios', '+57', '3205551234', '+573205551234')
     RETURNING id`,
  ).first<{ id: number }>();
  await env.DB.prepare(
    `INSERT INTO orders (order_id, customer_id, program_code, amount, currency, tax)
     VALUES ('SQUAI-ONE-TEST', ?, 'squai-one', 399000, 'COP', 'vat-19')`,
  )
    .bind(customer?.id)
    .run();
});

afterEach(() => vi.restoreAllMocks());

describe('reintentos de facturas en el cron', () => {
  it('una falla transitoria seguida de exito deja un solo documento aceptado con el mismo numero y CUFE', async () => {
    const dian = mockDian({ down: true });
    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE);
    const [failed] = await documents();
    expect(failed).toMatchObject({ status: 'pending', number: 990000000 });
    expect(failed?.cufe).toMatch(/^[0-9a-f]{96}$/);

    dian.down = false;
    await runCron(later(1));

    expect(await documents()).toEqual([
      expect.objectContaining({ status: 'accepted', number: failed?.number, cufe: failed?.cufe, issued_at: failed?.issued_at }),
    ]);
    expect(sentMethods(dian).slice(1)).toEqual(['GetStatus', 'SendTestSetAsync', 'GetStatusZip']);
  });

  it('no reenvia un documento que la DIAN ya acepto segun GetStatus', async () => {
    const dian = mockDian({ zipState: 'processing' });
    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE);
    expect(await documents()).toMatchObject([{ status: 'sent' }]);
    dian.calls = [];
    dian.statusByCufe = 'accepted';

    await runCron(later(1));

    expect(sentMethods(dian)).toEqual(['GetStatus']);
    expect(await documents()).toMatchObject([{ status: 'accepted' }]);
  });

  it('no envia ni reenvia la factura de una orden que Bold anulo', async () => {
    const dian = mockDian({ down: true });
    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE);
    await postWebhook(VOID_APPROVED_BODY, VOID_APPROVED_SIGNATURE);
    dian.down = false;
    dian.calls = [];

    await runCron(later(1));

    expect(dian.calls).toEqual([]);
    expect(await documents()).toMatchObject([{ status: 'pending', attempts: 1 }]);
  });

  it('no reintenta un documento recien intentado', async () => {
    const dian = mockDian({ down: true });
    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE);
    dian.calls = [];

    await runCron(new Date());

    expect(dian.calls).toEqual([]);
  });

  it('un rechazo publica la alerta rejected con los errores y el cron no lo reintenta', async () => {
    const dian = mockDian({ zipState: 'rejected' });
    const log = vi.spyOn(console, 'log');
    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE);
    expect(alerts(log)).toEqual([
      expect.objectContaining({ reason: 'rejected', orderId: 'SQUAI-ONE-TEST', errors: [expect.stringContaining('FAD06')] }),
    ]);
    dian.calls = [];

    await runCron(later(1));
    await runCron(later(30));

    expect(dian.calls).toEqual([]);
    expect(await documents()).toMatchObject([{ status: 'rejected' }]);
    expect(alerts(log)).toHaveLength(1);
  });

  it('un documento con mas de 24 horas sin aceptarse publica la alerta stuck una sola vez', async () => {
    const dian = mockDian({ down: true });
    const log = vi.spyOn(console, 'log');
    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE);

    await runCron(later(23));
    expect(alerts(log)).toEqual([]);

    await runCron(later(25));
    await runCron(later(26));

    expect(alerts(log)).toEqual([
      expect.objectContaining({ reason: 'stuck', orderId: 'SQUAI-ONE-TEST', number: 'SETP990000000' }),
    ]);
    expect(await documents()).toMatchObject([{ status: 'pending' }]);
    expect(dian.calls.length).toBeGreaterThan(1);
  });
});

describe('anulacion de una venta ya facturada', () => {
  it('deja la orden anulada, publica la alerta voided_invoiced y no emite nota credito', async () => {
    const dian = mockDian();
    const log = vi.spyOn(console, 'log');
    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE);
    const [invoice] = await documents();
    expect(invoice).toMatchObject({ kind: 'invoice', status: 'accepted' });
    dian.calls = [];

    await postWebhook(VOID_APPROVED_BODY, VOID_APPROVED_SIGNATURE);
    await postWebhook(VOID_APPROVED_BODY, VOID_APPROVED_SIGNATURE);
    await runCron(later(1));

    const order = await env.DB.prepare('SELECT status FROM orders WHERE order_id = ?').bind('SQUAI-ONE-TEST').first();
    expect(order).toEqual({ status: 'voided' });
    expect(alerts(log)).toEqual([
      expect.objectContaining({ reason: 'voided_invoiced', orderId: 'SQUAI-ONE-TEST', number: 'SETP990000000', cufe: invoice?.cufe }),
    ]);
    expect(await documents()).toEqual([invoice]);
    expect(dian.calls).toEqual([]);
  });

  it('una anulacion de una orden sin factura no publica alertas', async () => {
    mockDian();
    const log = vi.spyOn(console, 'log');

    await postWebhook(VOID_APPROVED_BODY, VOID_APPROVED_SIGNATURE);

    expect(alerts(log)).toEqual([]);
  });
});
