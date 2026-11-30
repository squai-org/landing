import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import doc from '../../docs/facturacion-electronica.md?raw';
import { insertManualInvoiceOrder } from '../fixtures/orders';

const queries = [...doc.matchAll(/```sql\r?\n([\s\S]*?)```/g)].map(([, sql = '']) => sql.trim());

const buyer = { type: 'cc', number: '1020304050' };

beforeAll(async () => {
  await env.DB.prepare(
    `INSERT INTO customers (email, full_name, country_code, phone, phone_e164)
     VALUES ('doc@x.co', 'Ana Rojas', '+57', '3001112222', '+573001112222')`
  ).run();
  await insertManualInvoiceOrder(env.DB, 'doc-consumidor-final', 'approved', '2026-12-10T15:00:00.000Z');
  await insertManualInvoiceOrder(env.DB, 'doc-identificado-usd', 'approved', '2026-12-11T15:00:00.000Z', buyer, 'USD', 147);
  await insertManualInvoiceOrder(env.DB, 'doc-anulada', 'voided', '2026-12-12T15:00:00.000Z');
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
