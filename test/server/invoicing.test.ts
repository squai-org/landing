import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/server/index';
import { invoicePolling } from '../../src/config/dian';
import {
  APPROVED_SALE_BODY,
  APPROVED_SALE_SIGNATURE,
  PSE_APPROVED_BODY,
  PSE_APPROVED_SIGNATURE,
  REJECTED_SALE_BODY,
  REJECTED_SALE_SIGNATURE,
  TEST_IDENTITY_KEY,
  TEST_SECRET_KEY,
} from '../fixtures/bold';
import { TEST_CERTIFICATE_PEM } from '../fixtures/dian-certificate';
import { loggedEvents, loggedText } from '../fixtures/events';

const HAB_URL = 'https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc';
const PROD_URL = 'https://vpfe.dian.gov.co/WcfDianCustomerServices.svc';
const SOFTWARE_PIN = 'pin-secreto-75315';
const TEST_SET_ID = '11111111-2222-3333-4444-555555555555';
const WCF_NS = 'http://wcf.dian.colombia';

const dianConfig = (overrides: { url?: string; testSetId?: string | null; validTo?: string; from?: number; to?: number } = {}) =>
  JSON.stringify({
    url: overrides.url ?? HAB_URL,
    softwareId: 'software-de-prueba',
    ...(overrides.testSetId === null ? {} : { testSetId: overrides.testSetId ?? TEST_SET_ID }),
    issuerAddress: 'Calle Falsa 123',
    resolution: {
      number: '18760000001',
      prefix: 'SETP',
      from: overrides.from ?? 990000000,
      to: overrides.to ?? 995000000,
      validFrom: '2019-01-19',
      validTo: overrides.validTo ?? '2030-01-19',
      technicalKey: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
    },
  });

const keys = {
  BOLD_IDENTITY_KEY: TEST_IDENTITY_KEY,
  BOLD_SECRET_KEY: TEST_SECRET_KEY,
  DIAN_SOFTWARE_PIN: SOFTWARE_PIN,
  DIAN_CERTIFICATE: TEST_CERTIFICATE_PEM,
};

const envelope = (method: string, inner: string) =>
  `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><${method}Response xmlns="${WCF_NS}"><${method}Result xmlns:b="http://schemas.datacontract.org/2004/07/DianResponse" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">${inner}</${method}Result></${method}Response></s:Body></s:Envelope>`;

const dianResponse = (state: 'accepted' | 'rejected' | 'processing') => {
  const [isValid, code, description, errors] =
    state === 'accepted'
      ? ['true', '00', 'Procesado Correctamente.', []]
      : state === 'rejected'
        ? ['false', '99', 'Validación contiene errores en campos mandatorios.', ['Regla: FAD06, Rechazo: Valor del CUFE no está calculado correctamente.']]
        : ['false', '', 'Batch en proceso de validación.', []];
  return `<b:ErrorMessage xmlns:c="http://schemas.microsoft.com/2003/10/Serialization/Arrays">${errors.map((error) => `<c:string>${error}</c:string>`).join('')}</b:ErrorMessage><b:IsValid>${isValid}</b:IsValid><b:StatusCode>${code}</b:StatusCode><b:StatusDescription>${description}</b:StatusDescription><b:XmlBase64Bytes>PD94bWwg</b:XmlBase64Bytes><b:XmlDocumentKey>cufe</b:XmlDocumentKey>`;
};

interface DianScript {
  zipStates?: ('accepted' | 'rejected' | 'processing')[];
  billState?: 'accepted' | 'rejected' | 'processing';
  failWith?: number;
}

const soapMethod = (init: RequestInit | undefined) =>
  /action="[^"]*\/(\w+)"/.exec(new Headers(init?.headers).get('content-type') ?? '')?.[1] ?? '';

const mockOutbound = (script: DianScript = {}) => {
  const zipStates = [...(script.zipStates ?? ['accepted'])];
  const dianCalls: { url: string; method: string; body: string }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith('https://vpfe')) {
      const method = soapMethod(init);
      dianCalls.push({ url, method, body: String(init?.body) });
      if (script.failWith) return new Response('Servicio no disponible', { status: script.failWith });
      if (method === 'SendTestSetAsync') {
        return new Response(
          envelope('SendTestSetAsync', `<b:ErrorMessageList i:nil="true"/><b:ZipKey>zip-key-${dianCalls.length}</b:ZipKey>`),
        );
      }
      if (method === 'GetStatusZip') {
        const state = zipStates.length > 1 ? zipStates.shift() : zipStates[0];
        return new Response(envelope('GetStatusZip', `<b:DianResponse>${dianResponse(state ?? 'accepted')}</b:DianResponse>`));
      }
      if (method === 'SendBillSync') return new Response(envelope('SendBillSync', dianResponse(script.billState ?? 'accepted')));
      throw new Error(`Metodo DIAN inesperado: ${method}`);
    }
    if (url.startsWith('https://api.brevo.com')) return new Response('{}', { status: 201 });
    throw new Error(`Peticion inesperada: ${url}`);
  });
  return dianCalls;
};

const postWebhook = async (body: string, signature: string, extraEnv: Record<string, string> = {}) => {
  const ctx = createExecutionContext();
  const res = await app.request(
    'https://squai.io/api/checkout/webhook',
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bold-signature': signature }, body },
    { ...env, ...keys, ...extraEnv },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
};

const documents = async () =>
  (
    await env.DB.prepare(
      'SELECT order_id, kind, prefix, number, cufe, status, track_id, attempts, issued_at FROM electronic_documents ORDER BY number',
    ).all<Record<string, unknown>>()
  ).results;

const seedOrder = async (orderId: string) => {
  const customer = await env.DB.prepare(
    `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
     VALUES (?, 'Ana Maria Rios', '+57', '3205551234', '+573205551234')
     ON CONFLICT (email) DO UPDATE SET full_name = excluded.full_name
     RETURNING id`,
  )
    .bind('ana@empresa.co')
    .first<{ id: number }>();
  await env.DB.prepare(
    `INSERT INTO orders (order_id, customer_id, program_code, amount, currency, tax)
     VALUES (?, ?, 'squai-one', 399000, 'COP', 'vat-19')`,
  )
    .bind(orderId, customer?.id)
    .run();
};

const events = loggedEvents;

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
  await seedOrder('SQUAI-ONE-TEST');
  await seedOrder('SQUAI-ONE-TEST-PSE');
});

afterEach(() => vi.restoreAllMocks());

describe('facturacion de ordenes aprobadas', () => {
  it('en habilitacion envia la factura con SendTestSetAsync y la deja aceptada', async () => {
    const dianCalls = mockOutbound({ zipStates: ['processing', 'accepted'] });

    const res = await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, { DIAN_CONFIG: dianConfig() });

    expect(res.status).toBe(200);
    expect(dianCalls.map((call) => [call.url, call.method])).toEqual([
      [HAB_URL, 'SendTestSetAsync'],
      [HAB_URL, 'GetStatusZip'],
      [HAB_URL, 'GetStatusZip'],
    ]);
    expect(dianCalls[0]?.body).toContain(`<wcf:testSetId>${TEST_SET_ID}</wcf:testSetId>`);
    const [document] = await documents();
    expect(document).toMatchObject({
      order_id: 'SQUAI-ONE-TEST',
      kind: 'invoice',
      prefix: 'SETP',
      number: 990000000,
      status: 'accepted',
      track_id: 'zip-key-1',
      attempts: 1,
    });
    expect(document?.cufe).toMatch(/^[0-9a-f]{96}$/);
  });

  it('sin DIAN_CONFIG no crea documentos ni llama a la DIAN, y lo deja en el log', async () => {
    const dianCalls = mockOutbound();
    const log = vi.spyOn(console, 'log');

    const res = await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE);

    expect(res.status).toBe(200);
    expect(dianCalls).toEqual([]);
    expect(await documents()).toEqual([]);
    expect(events(log)).toContainEqual(
      expect.objectContaining({ event: 'invoice.skipped', reason: 'no_config', orderId: 'SQUAI-ONE-TEST' }),
    );
  });

  it.each([
    ['invalido', '{"url":"no-es-url"}'],
    ['vencido', dianConfig({ validTo: '2020-01-01' })],
  ])('con DIAN_CONFIG %s no factura y publica la alerta resolution_invalid', async (_case, config) => {
    const dianCalls = mockOutbound();
    const log = vi.spyOn(console, 'log');

    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, { DIAN_CONFIG: config });

    expect(dianCalls).toEqual([]);
    expect(await documents()).toEqual([]);
    expect(events(log)).toContainEqual(
      expect.objectContaining({ event: 'invoice.alert', reason: 'resolution_invalid', orderId: 'SQUAI-ONE-TEST' }),
    );
  });

  it('con la resolucion agotada no factura y publica la alerta resolution_invalid', async () => {
    mockOutbound();
    const log = vi.spyOn(console, 'log');
    const config = dianConfig({ from: 990000000, to: 990000000 });

    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, { DIAN_CONFIG: config });
    await postWebhook(PSE_APPROVED_BODY, PSE_APPROVED_SIGNATURE, { DIAN_CONFIG: config });

    expect((await documents()).map((document) => document.order_id)).toEqual(['SQUAI-ONE-TEST']);
    expect(events(log)).toContainEqual(
      expect.objectContaining({ event: 'invoice.alert', reason: 'resolution_invalid', orderId: 'SQUAI-ONE-TEST-PSE' }),
    );
  });

  it('sin testSetId factura en produccion con SendBillSync', async () => {
    const dianCalls = mockOutbound({ billState: 'accepted' });

    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, {
      DIAN_CONFIG: dianConfig({ url: PROD_URL, testSetId: null }),
    });

    expect(dianCalls.map((call) => [call.url, call.method])).toEqual([[PROD_URL, 'SendBillSync']]);
    expect(await documents()).toMatchObject([{ status: 'accepted', number: 990000000, attempts: 1 }]);
  });

  it('las ordenes rechazadas no consumen numeracion y dos aprobaciones reciben numeros seguidos', async () => {
    mockOutbound();
    const config = { DIAN_CONFIG: dianConfig() };

    await postWebhook(REJECTED_SALE_BODY, REJECTED_SALE_SIGNATURE, config);
    expect(await documents()).toEqual([]);

    await postWebhook(PSE_APPROVED_BODY, PSE_APPROVED_SIGNATURE, config);
    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, config);
    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, config);

    expect((await documents()).map((document) => [document.order_id, document.number])).toEqual([
      ['SQUAI-ONE-TEST-PSE', 990000000],
      ['SQUAI-ONE-TEST', 990000001],
    ]);
  });

  it('un rechazo de la DIAN deja el documento rechazado y publica la alerta rejected', async () => {
    mockOutbound({ zipStates: ['rejected'] });
    const log = vi.spyOn(console, 'log');

    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, { DIAN_CONFIG: dianConfig() });

    expect(await documents()).toMatchObject([{ status: 'rejected' }]);
    expect(events(log)).toContainEqual(
      expect.objectContaining({ event: 'invoice.alert', reason: 'rejected', errors: [expect.stringContaining('FAD06')] }),
    );
  });

  it('una falla de la DIAN no impide la inscripcion ni la confirmacion', async () => {
    const dianCalls = mockOutbound({ failWith: 503 });
    const brevo = vi.mocked(globalThis.fetch);

    const res = await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, {
      DIAN_CONFIG: dianConfig(),
      BREVO_API_KEY: 'test_brevo_key',
    });

    expect(res.status).toBe(200);
    expect(dianCalls).toHaveLength(1);
    const order = await env.DB.prepare('SELECT status FROM orders WHERE order_id = ?').bind('SQUAI-ONE-TEST').first();
    expect(order).toEqual({ status: 'approved' });
    expect(brevo.mock.calls.some(([input]) => String(input).startsWith('https://api.brevo.com'))).toBe(true);
    expect(await documents()).toMatchObject([{ status: 'pending', attempts: 1, number: 990000000 }]);
  });

  it('sin certificado deja el documento pendiente con su numero', async () => {
    const dianCalls = mockOutbound();

    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, {
      DIAN_CONFIG: dianConfig(),
      DIAN_CERTIFICATE: '',
    });

    expect(dianCalls).toEqual([]);
    expect(await documents()).toMatchObject([{ status: 'pending', attempts: 1, number: 990000000 }]);
  });

  it('cada intento queda en un log estructurado sin llave, PIN ni datos del Cliente', async () => {
    mockOutbound({ zipStates: ['accepted'] });
    const log = vi.spyOn(console, 'log');
    const spies = [log, ...(['info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level))];

    await postWebhook(APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, { DIAN_CONFIG: dianConfig() });

    const [document] = await documents();
    expect(events(log)).toContainEqual(
      expect.objectContaining({
        event: 'invoice.attempt',
        orderId: 'SQUAI-ONE-TEST',
        number: 'SETP990000000',
        cufe: document?.cufe,
        trackId: 'zip-key-1',
        attempt: 1,
        status: 'accepted',
        statusCode: '00',
        durationMs: expect.any(Number),
      }),
    );
    const logged = spies.flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(' '))).join('\n');
    const privateKeyLine = TEST_CERTIFICATE_PEM.split('\n').find((line) => line.length > 40) ?? '';
    expect(logged).not.toContain(SOFTWARE_PIN);
    expect(logged).not.toContain(privateKeyLine);
    expect(logged).not.toContain('PRIVATE KEY');
    expect(logged).not.toContain('ana@empresa.co');
    expect(logged).not.toContain('Ana Maria Rios');
  });
});
