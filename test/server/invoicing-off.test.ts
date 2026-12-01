import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/server/index';
import { email } from '../../src/config/email';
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
import { seedOrder } from '../fixtures/orders';
import { postBoldWebhook } from '../fixtures/webhook';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const VOUCHER_URL = 'https://payments.api.bold.co/v2/payment-voucher/SQUAI-ONE-TEST';
const HOUR_MS = 60 * 60 * 1000;

const SECRETS = {
  DIAN_CONFIG: JSON.stringify({
    url: 'https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc',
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
  }),
  DIAN_CERTIFICATE: TEST_CERTIFICATE_PEM,
  DIAN_SOFTWARE_PIN: 'pin-secreto-75315',
};

type Secret = keyof typeof SECRETS;

const bindingsWithout = (missing: Secret) => ({
  ...env,
  BOLD_IDENTITY_KEY: TEST_IDENTITY_KEY,
  BOLD_SECRET_KEY: TEST_SECRET_KEY,
  BREVO_API_KEY: 'test_brevo_key',
  ...SECRETS,
  [missing]: undefined,
});

type Bindings = ReturnType<typeof bindingsWithout>;

const postWebhook = async (bindings: Bindings, body: string, signature: string) => {
  const res = await postBoldWebhook(bindings, body, signature);
  expect(res.status).toBe(200);
};

const returnFromBold = async (bindings: Bindings) => {
  const ctx = createExecutionContext();
  const res = await worker.request(
    'https://squai.io/api/checkout/status?order_id=SQUAI-ONE-TEST',
    { headers: { Origin: 'https://squai.io' } },
    bindings,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(200);
};

const runCron = async (bindings: Bindings, scheduledTime: Date) => {
  const ctx = createExecutionContext();
  await worker.scheduled(createScheduledController({ scheduledTime, cron: '*/5 * * * *' }), bindings, ctx);
  await waitOnExecutionContext(ctx);
};

interface Outbound {
  url: string;
  tags: string[];
  attachment: unknown;
}

const mockOutbound = () => {
  const calls: Outbound[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = url === BREVO_URL ? (JSON.parse(String(init?.body)) as { tags: string[]; attachment?: unknown }) : null;
    calls.push({ url, tags: body?.tags ?? [], attachment: body?.attachment });
    if (url === BREVO_URL) return new Response(JSON.stringify({ messageId: '<id@brevo>' }), { status: 201 });
    if (url === VOUCHER_URL) {
      return new Response(
        JSON.stringify({ payment_status: 'APPROVED', transaction_id: 'TX-4111-APPROVED', payment_method: 'CREDIT_CARD', total: 399000 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Peticion inesperada: ${url}`);
  });
  return calls;
};

const rows = async (table: string) =>
  (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all<Record<string, unknown>>()).results;

const billingEvents = (spy: { mock: { calls: unknown[][] } }) =>
  loggedEvents(spy).filter((event) => String(event.event).startsWith('invoice.') && event.event !== 'invoice.skipped');

const seedDocument = (orderId: string, status: 'accepted' | 'pending', number: number, issuedAt: Date) =>
  env.DB.prepare(
    `INSERT INTO electronic_documents (order_id, kind, prefix, number, cufe, status, issued_at)
     VALUES (?, 'invoice', 'SETP', ?, 'cufe-sembrado', ?, ?)`,
  )
    .bind(orderId, number, status, issuedAt.toISOString())
    .run();

interface EntryPoint {
  arrange: (bindings: Bindings) => Promise<void>;
  act: (bindings: Bindings) => Promise<void>;
  confirmedOrders: string[];
}

const approve = (bindings: Bindings) => postWebhook(bindings, APPROVED_SALE_BODY, APPROVED_SALE_SIGNATURE);

const nothing = async () => {};

const entryPoints: Record<string, EntryPoint> = {
  'orden aprobada': { arrange: nothing, act: approve, confirmedOrders: ['SQUAI-ONE-TEST'] },
  'retorno de Bold': { arrange: nothing, act: returnFromBold, confirmedOrders: ['SQUAI-ONE-TEST'] },
  'correo de confirmacion': {
    arrange: async () => {
      await seedDocument('SQUAI-ONE-TEST', 'accepted', 990000000, new Date());
    },
    act: approve,
    confirmedOrders: ['SQUAI-ONE-TEST'],
  },
  'venta anulada': {
    arrange: async (bindings) => {
      await approve(bindings);
      await seedDocument('SQUAI-ONE-TEST', 'accepted', 990000000, new Date());
    },
    act: (bindings) => postWebhook(bindings, VOID_APPROVED_BODY, VOID_APPROVED_SIGNATURE),
    confirmedOrders: ['SQUAI-ONE-TEST'],
  },
  cron: {
    arrange: async (bindings) => {
      await approve(bindings);
      await seedDocument('SQUAI-ONE-TEST', 'accepted', 990000000, new Date());
      await env.DB.prepare(
        `INSERT INTO orders (order_id, customer_id, program_code, amount, currency, tax, status)
         SELECT 'SQUAI-ONE-TEST-2', customer_id, 'squai-one', 399000, 'COP', 'vat-19', 'approved' FROM orders WHERE order_id = 'SQUAI-ONE-TEST'`,
      ).run();
      await seedDocument('SQUAI-ONE-TEST-2', 'pending', 990000001, new Date(Date.now() - 48 * HOUR_MS));
    },
    act: (bindings) => runCron(bindings, new Date(Date.now() + HOUR_MS)),
    confirmedOrders: ['SQUAI-ONE-TEST', 'SQUAI-ONE-TEST-2'],
  },
};

const templates = { ...email.templates };
beforeAll(() => {
  email.templates.confirmation = 4242;
  email.templates.invoice = 4343;
});
afterAll(() => {
  Object.assign(email.templates, templates);
});

beforeEach(async () => {
  for (const table of ['electronic_documents', 'document_sequences', 'email_messages', 'bold_transactions', 'orders', 'customers']) {
    await env.DB.exec(`DELETE FROM ${table}`);
  }
  await seedOrder('SQUAI-ONE-TEST');
});

afterEach(() => vi.restoreAllMocks());

describe.each(Object.keys(SECRETS) as Secret[])('facturacion apagada por falta de %s', (missing) => {
  it.each(Object.keys(entryPoints))('%s no toca facturacion y deja salir la confirmacion', async (name) => {
    const entryPoint = entryPoints[name] as EntryPoint;
    const bindings = bindingsWithout(missing);
    const outbound = mockOutbound();
    const log = vi.spyOn(console, 'log');
    await entryPoint.arrange(bindings);
    const documentsBefore = await rows('electronic_documents');

    await entryPoint.act(bindings);

    expect(await rows('electronic_documents')).toEqual(documentsBefore);
    expect(outbound.filter((call) => call.url !== BREVO_URL && call.url !== VOUCHER_URL)).toEqual([]);
    expect(outbound.filter((call) => call.tags.includes('invoice'))).toEqual([]);
    expect(outbound.filter((call) => call.attachment !== undefined)).toEqual([]);
    expect(await rows('document_sequences')).toEqual([]);
    expect(await env.DB.prepare(`SELECT 1 FROM email_messages WHERE kind = 'invoice' OR includes_invoice = 1`).first()).toBeNull();
    expect(billingEvents(log)).toEqual([]);
    expect(outbound.filter((call) => call.tags.includes('confirmation'))).toHaveLength(entryPoint.confirmedOrders.length);
    expect(
      (await env.DB.prepare(`SELECT order_id, status FROM email_messages WHERE kind = 'confirmation' ORDER BY order_id`).all()).results,
    ).toEqual(entryPoint.confirmedOrders.map((orderId) => ({ order_id: orderId, status: 'sent' })));
  });
});

describe('orden aprobada con la facturacion apagada', () => {
  it('deja invoice.skipped en el log con el motivo no_config', async () => {
    mockOutbound();
    const log = vi.spyOn(console, 'log');

    await approve(bindingsWithout('DIAN_CERTIFICATE'));

    expect(loggedEvents(log)).toContainEqual(
      expect.objectContaining({ event: 'invoice.skipped', reason: 'no_config', orderId: 'SQUAI-ONE-TEST' }),
    );
  });
});
