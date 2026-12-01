import { env } from 'cloudflare:test';

export const seedOrder = async (orderId: string) => {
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

export interface ManualInvoiceBuyer {
  type: string;
  number: string;
  company?: string;
}

export const insertManualInvoiceOrder = (
  db: D1Database,
  orderId: string,
  status: string,
  confirmedAt: string | null,
  buyer: ManualInvoiceBuyer | null = null,
  currency = 'COP',
  amount = 440000,
) =>
  db
    .prepare(
      `INSERT INTO orders (order_id, customer_id, program_code, status, amount, currency, payment_method, tax,
         confirmed_at, buyer_document_type, buyer_document_number, buyer_company_name)
       VALUES (?, (SELECT id FROM customers LIMIT 1), 'squai-one', ?, ?, ?, 'CREDIT_CARD', 'vat-19', ?, ?, ?, ?)`,
    )
    .bind(orderId, status, amount, currency, confirmedAt, buyer?.type ?? null, buyer?.number ?? null, buyer?.company ?? null)
    .run();
