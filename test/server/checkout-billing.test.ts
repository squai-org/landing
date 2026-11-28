import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import app from '../../src/server/index';
import { TEST_IDENTITY_KEY, TEST_SECRET_KEY } from '../fixtures/bold';

const withKeys = { ...env, BOLD_IDENTITY_KEY: TEST_IDENTITY_KEY, BOLD_SECRET_KEY: TEST_SECRET_KEY };
const PROGRAM = 'programa-facturable';

let ipCounter = 0;
const nextIp = () => `198.51.100.${++ipCounter % 250}`;

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO programs (code, description) VALUES (?, 'Programa facturable') ON CONFLICT DO NOTHING`).bind(PROGRAM),
    env.DB.prepare(
      `INSERT INTO program_prices (program_code, currency, amount, valid_from)
       VALUES (?, 'COP', 399000, '2020-01-01T05:00:00.000Z') ON CONFLICT DO NOTHING`
    ).bind(PROGRAM),
    env.DB.prepare(
      `INSERT INTO program_limits (program_code, opens_at, closes_at, capacity)
       VALUES (?, '2020-01-01T05:00:00.000Z', '2100-01-01T05:00:00.000Z', 1000) ON CONFLICT DO NOTHING`
    ).bind(PROGRAM),
  ]);
});

beforeEach(async () => {
  await env.DB.exec('DELETE FROM orders');
  await env.DB.exec('DELETE FROM customers');
});

const basePayload = {
  program: PROGRAM,
  currency: 'COP',
  full_name: 'Ana Rios',
  email: 'ana@empresa.co',
  country_code: '+57',
  phone: '3205551234',
};

const postSession = (body: Record<string, unknown>) =>
  app.request(
    'https://squai.io/api/checkout/session',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://squai.io', 'CF-Connecting-IP': nextIp() },
      body: JSON.stringify({ ...basePayload, ...body }),
    },
    withKeys
  );

const storedBuyer = () =>
  env.DB.prepare('SELECT buyer_document_type, buyer_document_number, buyer_company_name FROM orders').first();

const fieldErrors = async (res: Response) =>
  ((await res.json()) as { error: { code: string; fields: Record<string, string> } }).error;

describe('datos de facturacion en POST /api/checkout/session', () => {
  it('sin la casilla abre la sesion como hoy y no guarda comprador', async () => {
    const res = await postSession({ buyer_document_type: 'cc', buyer_document_number: 'no-se-valida' });

    expect(res.status).toBe(201);
    expect(await storedBuyer()).toEqual({
      buyer_document_type: null,
      buyer_document_number: null,
      buyer_company_name: null,
    });
  });

  it('con la casilla guarda el tipo y el numero normalizado de una cedula', async () => {
    const res = await postSession({
      invoice_requested: 'on',
      buyer_document_type: 'cc',
      buyer_document_number: ' 1.020.304.050 ',
      buyer_company_name: 'Se ignora si no es NIT',
    });

    expect(res.status).toBe(201);
    expect(await storedBuyer()).toEqual({
      buyer_document_type: 'cc',
      buyer_document_number: '1020304050',
      buyer_company_name: null,
    });
  });

  it('guarda la razon social de un NIT', async () => {
    const res = await postSession({
      invoice_requested: 'on',
      buyer_document_type: 'nit',
      buyer_document_number: '900.373.076',
      buyer_company_name: '  Empresa   de Prueba S.A.S. ',
    });

    expect(res.status).toBe(201);
    expect(await storedBuyer()).toEqual({
      buyer_document_type: 'nit',
      buyer_document_number: '900373076',
      buyer_company_name: 'Empresa de Prueba S.A.S.',
    });
  });

  it('acepta un pasaporte alfanumerico y lo guarda en mayusculas', async () => {
    const res = await postSession({ invoice_requested: 'on', buyer_document_type: 'passport', buyer_document_number: 'ab 123-456' });

    expect(res.status).toBe(201);
    expect(await storedBuyer()).toMatchObject({ buyer_document_type: 'passport', buyer_document_number: 'AB123456' });
  });

  it('rechaza el tipo faltante senalando el campo y no abre orden', async () => {
    const res = await postSession({ invoice_requested: 'on', buyer_document_number: '1020304050' });

    expect(res.status).toBe(400);
    const error = await fieldErrors(res);
    expect(error.code).toBe('validation_failed');
    expect(Object.keys(error.fields)).toEqual(['buyer_document_type']);
    expect(await storedBuyer()).toBeNull();
  });

  it('rechaza un tipo fuera del catalogo senalando el campo', async () => {
    const res = await postSession({ invoice_requested: 'on', buyer_document_type: 'ti', buyer_document_number: '1020304050' });

    expect(res.status).toBe(400);
    expect(Object.keys((await fieldErrors(res)).fields)).toEqual(['buyer_document_type']);
  });

  it.each([
    ['cc', ''],
    ['cc', '12A45'],
    ['cc', '0123456'],
    ['nit', '90037307-6'],
    ['nit', '12'],
    ['foreign_nit', '!!'],
  ])('rechaza el numero %s "%s" senalando el campo', async (type, number) => {
    const res = await postSession({
      invoice_requested: 'on',
      buyer_document_type: type,
      buyer_document_number: number,
      buyer_company_name: 'Empresa de Prueba S.A.S.',
    });

    expect(res.status).toBe(400);
    expect(Object.keys((await fieldErrors(res)).fields)).toEqual(['buyer_document_number']);
  });

  it('rechaza un NIT sin razon social senalando el campo', async () => {
    const res = await postSession({ invoice_requested: 'on', buyer_document_type: 'nit', buyer_document_number: '900373076', buyer_company_name: ' ' });

    expect(res.status).toBe(400);
    expect(Object.keys((await fieldErrors(res)).fields)).toEqual(['buyer_company_name']);
  });
});

describe('datos de facturacion al retomar la compra', () => {
  it('la orden nueva conserva el comprador de la orden que se retoma', async () => {
    await postSession({
      invoice_requested: 'on',
      buyer_document_type: 'nit',
      buyer_document_number: '900373076',
      buyer_company_name: 'Empresa de Prueba S.A.S.',
    });
    const previous = await env.DB.prepare('SELECT order_id FROM orders').first<{ order_id: string }>();
    await env.DB.prepare(`UPDATE orders SET status = 'rejected'`).run();

    const res = await app.request(
      'https://squai.io/api/checkout/resume',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://squai.io', 'CF-Connecting-IP': nextIp() },
        body: JSON.stringify({ order_id: previous?.order_id }),
      },
      withKeys
    );

    expect(res.status).toBe(201);
    const resumed = await env.DB.prepare(
      'SELECT buyer_document_type, buyer_document_number, buyer_company_name FROM orders WHERE order_id <> ?'
    )
      .bind(previous?.order_id)
      .first();
    expect(resumed).toEqual({
      buyer_document_type: 'nit',
      buyer_document_number: '900373076',
      buyer_company_name: 'Empresa de Prueba S.A.S.',
    });
  });
});
