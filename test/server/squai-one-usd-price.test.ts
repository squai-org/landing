import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { createCheckoutSession } from '../../src/server/services/checkout.service';
import { loadProgram } from '../../src/server/services/program.service';
import { TEST_IDENTITY_KEY, TEST_SECRET_KEY } from '../fixtures/bold';

const PROGRAM = 'squai-one';
const REFERENCE_SWITCH = new Date('2027-01-01T05:00:00.000Z');

const withKeys = { ...env, BOLD_IDENTITY_KEY: TEST_IDENTITY_KEY, BOLD_SECRET_KEY: TEST_SECRET_KEY };

const meta = { sourcePage: null, ipCountry: 'US', userAgent: null, ip: null };

const input = {
  program: PROGRAM,
  currency: 'USD' as const,
  full_name: 'Ana Rios',
  email: 'ana@squai.co',
  country_code: '+57',
  phone: '3205551234',
  referral_source: 'instagram' as const,
  'cf-turnstile-response': undefined,
  buyer: null,
};

let discountedNow: Date;

beforeAll(async () => {
  const row = await env.DB.prepare(
    `SELECT max(valid_from) AS valid_from FROM program_prices
     WHERE program_code = ? AND currency = 'USD' AND valid_from < ?`
  )
    .bind(PROGRAM, REFERENCE_SWITCH.toISOString())
    .first<{ valid_from: string }>();
  discountedNow = new Date(row!.valid_from);
  await env.DB.prepare(`UPDATE program_limits SET opens_at = '2020-01-01T05:00:00.000Z', closes_at = '2100-01-01T05:00:00.000Z' WHERE program_code = ?`)
    .bind(PROGRAM)
    .run();
});

describe('precio USD durante el descuento', () => {
  it('la API de precio devuelve 148 USD y deja el COP vigente igual', async () => {
    const program = await loadProgram(withKeys, PROGRAM, discountedNow, 'US');

    expect(program.prices).toEqual({ COP: 440000, USD: 148 });
  });

  it('el precio de referencia y el de enero no cambian', async () => {
    const program = await loadProgram(withKeys, PROGRAM, REFERENCE_SWITCH, 'US');

    expect(program.prices).toEqual({ COP: 550000, USD: 185 });
  });

  it('una orden nueva en USD se crea con 148', async () => {
    const session = await createCheckoutSession(withKeys, input, meta, discountedNow);
    expect(session).toMatchObject({ amount: 148, currency: 'USD' });

    const order = await env.DB.prepare('SELECT amount, currency FROM orders WHERE order_id = ?')
      .bind(session.orderId)
      .first();
    expect(order).toEqual({ amount: 148, currency: 'USD' });
  });
});
