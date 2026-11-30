import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import doc from '../../docs/facturacion-electronica.md?raw';

const queries = [...doc.matchAll(/```sql\r?\n([\s\S]*?)```/g)].map(([, sql = '']) => sql.trim());

const insertOrder = (orderId: string, status: string, confirmedAt: string, currency: string, amount: number, buyerType: string | null) =>
  env.DB.prepare(
    `INSERT INTO orders (order_id, customer_id, program_code, status, amount, currency, payment_method, tax,
       confirmed_at, buyer_document_type, buyer_document_number)
     VALUES (?, (SELECT id FROM customers WHERE email = 'doc@x.co'), 'squai-one', ?, ?, ?, 'CREDIT_CARD', 'vat-19', ?, ?, ?)`
  )
    .bind(orderId, status, amount, currency, confirmedAt, buyerType, buyerType && '1020304050')
    .run();

beforeAll(async () => {
  await env.DB.prepare(
    `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
     VALUES ('doc@x.co', 'Ana Rojas', '+57', '3001112222', '+573001112222')`
  ).run();
  await insertOrder('doc-consumidor-final', 'approved', '2026-12-10T15:00:00.000Z', 'COP', 440000, null);
  await insertOrder('doc-identificado-usd', 'approved', '2026-12-11T15:00:00.000Z', 'USD', 147, 'cc');
  await insertOrder('doc-anulada', 'voided', '2026-12-12T15:00:00.000Z', 'COP', 440000, null);
});

describe('docs/facturacion-electronica.md', () => {
  it('trae consultas listas para copiar', () => {
    expect(queries.length).toBeGreaterThan(0);
  });

  it.each(queries.map((sql) => [sql.split('\n')[0] ?? sql, sql]))('la consulta "%s" corre contra la vista manual_invoices y devuelve filas', async (_title, sql) => {
    const { results } = await env.DB.prepare(sql).all();

    expect(results.length).toBeGreaterThan(0);
  });
});
