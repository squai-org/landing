import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/server/index';
import { invoicePolling } from '../../src/config/dian';
import { APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE, TEST_IDENTITY_KEY, TEST_SECRET_KEY } from '../fixtures/bold';
import { TEST_CERTIFICATE_PEM } from '../fixtures/dian-certificate';

const HAB_URL = 'https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc';
const TRM_URL = 'https://www.datos.gov.co/resource/32sa-8pi3.json';
const WCF_NS = 'http://wcf.dian.colombia';
const USD_AMOUNT = 185;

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

const workerEnv = {
  BOLD_IDENTITY_KEY: TEST_IDENTITY_KEY,
  BOLD_SECRET_KEY: TEST_SECRET_KEY,
  DIAN_SOFTWARE_PIN: 'pin-secreto-75315',
  DIAN_CERTIFICATE: TEST_CERTIFICATE_PEM,
  DIAN_CONFIG,
};

const TRM_ROWS = [
  { valor: '3592.03', unidad: 'COP', vigenciadesde: '2026-11-25T00:00:00.000', vigenciahasta: '2026-11-25T00:00:00.000' },
  { valor: '3630.89', unidad: 'COP', vigenciadesde: '2026-11-26T00:00:00.000', vigenciahasta: '2026-11-27T00:00:00.000' },
  { valor: '3498.46', unidad: 'COP', vigenciadesde: '2026-11-28T00:00:00.000', vigenciahasta: '2026-11-30T00:00:00.000' },
];

const datasetAnswer = (url: URL) => {
  const where = url.searchParams.get('$where') ?? '';
  const [day] = /\d{4}-\d{2}-\d{2}/.exec(where) ?? [];
  if (!day) return [];
  return TRM_ROWS.filter((row) => row.vigenciadesde.slice(0, 10) <= day && row.vigenciahasta.slice(0, 10) >= day);
};

const accepted = `<b:ErrorMessage xmlns:c="http://schemas.microsoft.com/2003/10/Serialization/Arrays"></b:ErrorMessage><b:IsValid>true</b:IsValid><b:StatusCode>00</b:StatusCode><b:StatusDescription>Procesado Correctamente.</b:StatusDescription><b:XmlBase64Bytes>PD94bWwg</b:XmlBase64Bytes><b:XmlDocumentKey>cufe</b:XmlDocumentKey>`;

const envelope = (method: string, inner: string) =>
  `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><${method}Response xmlns="${WCF_NS}"><${method}Result xmlns:b="http://schemas.datacontract.org/2004/07/DianResponse" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">${inner}</${method}Result></${method}Response></s:Body></s:Envelope>`;

const soapMethod = (init: RequestInit | undefined) =>
  /action="[^"]*\/(\w+)"/.exec(new Headers(init?.headers).get('content-type') ?? '')?.[1] ?? '';

const mockOutbound = (trm: 'dataset' | 'down' | 'empty' = 'dataset') => {
  const sent: string[] = [];
  const trmQueries: URL[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith(TRM_URL)) {
      const parsed = new URL(url);
      trmQueries.push(parsed);
      if (trm === 'down') return new Response('Service Unavailable', { status: 503 });
      return Response.json(trm === 'empty' ? [] : datasetAnswer(parsed));
    }
    if (url.startsWith('https://vpfe')) {
      const method = soapMethod(init);
      if (method === 'SendTestSetAsync') {
        sent.push(/<wcf:contentFile>([^<]+)</.exec(String(init?.body))?.[1] ?? '');
        return new Response(envelope(method, '<b:ErrorMessageList i:nil="true"/><b:ZipKey>zip-key-1</b:ZipKey>'));
      }
      if (method === 'GetStatusZip') return new Response(envelope(method, `<b:DianResponse>${accepted}</b:DianResponse>`));
      throw new Error(`Metodo DIAN inesperado: ${method}`);
    }
    if (url.startsWith('https://api.brevo.com')) return new Response('{}', { status: 201 });
    throw new Error(`Peticion inesperada: ${url}`);
  });
  return { sent, trmQueries };
};

const unzipXml = async (base64: string) => {
  const zip = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const view = new DataView(zip.buffer);
  const dataStart = 30 + view.getUint16(26, true);
  const compressed = zip.subarray(dataStart, dataStart + view.getUint32(18, true));
  return new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
};

const tag = (xml: string, name: string) => new RegExp(`<${name}[^>]*>([^<]*)</${name}>`).exec(xml)?.[1];

const approveAt = async (instant: string) => {
  vi.setSystemTime(new Date(instant));
  const ctx = createExecutionContext();
  const res = await app.request(
    'https://squai.io/api/checkout/webhook',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bold-signature': APPROVED_SALE_SIGNATURE },
      body: APPROVED_SALE_BODY,
    },
    { ...env, ...workerEnv },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
};

const runCronAt = async (instant: string) => {
  vi.setSystemTime(new Date(instant));
  const ctx = createExecutionContext();
  await app.scheduled(
    createScheduledController({ scheduledTime: new Date(instant), cron: '*/5 * * * *' }),
    { ...env, ...workerEnv },
    ctx,
  );
  await waitOnExecutionContext(ctx);
};

const invoiceDocument = () =>
  env.DB.prepare('SELECT status, attempts, number FROM electronic_documents WHERE order_id = ?')
    .bind('SQUAI-ONE-TEST')
    .first<Record<string, unknown>>();

const loggedEvents = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.flatMap(([line]) => {
    try {
      return [JSON.parse(String(line)) as Record<string, unknown>];
    } catch {
      return [];
    }
  });

const pollingDefaults = { ...invoicePolling };
beforeAll(() => {
  invoicePolling.intervalMs = 0;
});
afterAll(() => {
  Object.assign(invoicePolling, pollingDefaults);
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  for (const table of ['electronic_documents', 'document_sequences', 'email_messages', 'bold_transactions', 'orders', 'customers']) {
    await env.DB.exec(`DELETE FROM ${table}`);
  }
  const customer = await env.DB.prepare(
    `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
     VALUES ('ana@empresa.co', 'Ana Maria Rios', '+57', '3205551234', '+573205551234') RETURNING id`,
  ).first<{ id: number }>();
  await env.DB.prepare(
    `INSERT INTO orders (order_id, customer_id, program_code, amount, currency, tax)
     VALUES ('SQUAI-ONE-TEST', ?, 'squai-one', ?, 'USD', 'vat-19')`,
  )
    .bind(customer?.id, USD_AMOUNT)
    .run();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('facturacion de ordenes en USD', () => {
  it('factura en COP con el monto por la TRM del dia de emision e informa la tasa hacia USD', async () => {
    const { sent } = mockOutbound();

    await approveAt('2026-11-26T15:00:00Z');

    expect(await invoiceDocument()).toMatchObject({ status: 'accepted', attempts: 1 });
    const xml = await unzipXml(sent[0] ?? '');
    const trm = Number(TRM_ROWS[1]?.valor);
    const totalCents = Math.round(USD_AMOUNT * trm * 100);
    const baseCents = Math.round((totalCents * 100) / 119);
    const pesos = (cents: number) => (cents / 100).toFixed(2);

    expect(tag(xml, 'cbc:DocumentCurrencyCode')).toBe('COP');
    expect(tag(xml, 'cbc:PayableAmount')).toBe(pesos(totalCents));
    expect(tag(xml, 'cbc:LineExtensionAmount')).toBe(pesos(baseCents));
    expect(tag(xml, 'cbc:TaxAmount')).toBe(pesos(totalCents - baseCents));
    expect(xml).toContain(
      `<cac:PaymentExchangeRate><cbc:SourceCurrencyCode>COP</cbc:SourceCurrencyCode><cbc:SourceCurrencyBaseRate>1.00</cbc:SourceCurrencyBaseRate><cbc:TargetCurrencyCode>USD</cbc:TargetCurrencyCode><cbc:TargetCurrencyBaseRate>1.00</cbc:TargetCurrencyBaseRate><cbc:CalculationRate>${TRM_ROWS[1]?.valor}</cbc:CalculationRate><cbc:Date>2026-11-26</cbc:Date></cac:PaymentExchangeRate>`,
    );
    expect(xml.indexOf('<cac:PaymentExchangeRate>')).toBeGreaterThan(xml.indexOf('<cac:PaymentMeans>'));
    expect(xml.indexOf('<cac:PaymentExchangeRate>')).toBeLessThan(xml.indexOf('<cac:TaxTotal>'));
  });

  it.each([
    ['el ultimo dia de una vigencia en la noche de Colombia', '2026-11-28T04:59:00Z', 1, '2026-11-27'],
    ['el primer dia de la vigencia siguiente', '2026-11-28T05:00:00Z', 2, '2026-11-28'],
  ])('usa la TRM vigente en la fecha de emision: %s', async (_case, instant, row, day) => {
    const { sent, trmQueries } = mockOutbound();

    await approveAt(instant);

    const xml = await unzipXml(sent[0] ?? '');
    expect(tag(xml, 'cbc:CalculationRate')).toBe(TRM_ROWS[row]?.valor);
    expect(tag(xml, 'cbc:Date')).toBe(day);
    expect(tag(xml, 'cbc:IssueDate')).toBe(day);
    expect(trmQueries[0]?.searchParams.get('$where')).toContain(day);
  });

  it.each([
    ['datos.gov.co no responde', 'down'],
    ['no hay TRM para la fecha', 'empty'],
  ] as const)('si %s deja la factura pendiente con el motivo en el log y no la envia', async (_case, trm) => {
    const { sent } = mockOutbound(trm);
    const log = vi.spyOn(console, 'log');

    const res = await approveAt('2026-11-26T15:00:00Z');

    expect(res.status).toBe(200);
    expect(sent).toEqual([]);
    expect(await invoiceDocument()).toMatchObject({ status: 'pending', attempts: 1, number: 990000000 });
    expect(loggedEvents(log)).toContainEqual(
      expect.objectContaining({
        event: 'invoice.attempt',
        orderId: 'SQUAI-ONE-TEST',
        status: 'pending',
        errors: [expect.stringContaining('TRM')],
      }),
    );
  });

  it('el cron reintenta la factura pendiente por TRM con la tasa de la fecha de emision', async () => {
    mockOutbound('down');
    await approveAt('2026-11-26T15:00:00Z');
    vi.restoreAllMocks();
    const { sent, trmQueries } = mockOutbound();

    await runCronAt('2026-11-28T15:00:00Z');

    expect(await invoiceDocument()).toMatchObject({ status: 'accepted', attempts: 2, number: 990000000 });
    const xml = await unzipXml(sent[0] ?? '');
    expect(tag(xml, 'cbc:CalculationRate')).toBe(TRM_ROWS[1]?.valor);
    expect(tag(xml, 'cbc:IssueDate')).toBe('2026-11-26');
    expect(trmQueries[0]?.searchParams.get('$where')).toContain('2026-11-26');
  });
});
