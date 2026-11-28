import type { Currency, Tax } from '../../config/checkout';
import type { Buyer } from '../dian';
import { normalizeEmail } from '../lib/email';

export type OrderStatus = 'pending' | 'processing' | 'approved' | 'rejected' | 'failed' | 'voided';

export interface NewOrder {
  orderId: string;
  customerId: number;
  programCode: string;
  referralSource: string | null;
  amount: number;
  currency: Currency;
  tax: Tax;
  sourcePage: string | null;
  ipCountry: string | null;
  userAgent: string | null;
  buyer: Buyer | null;
}

export interface Order extends Omit<NewOrder, 'tax'> {
  tax: Tax | null;
  id: number;
  status: OrderStatus;
  boldTransactionId: string | null;
  paymentMethod: string | null;
  createdAt: string;
  confirmedAt: string | null;
}

const INSERT_SQL = `
  INSERT INTO orders
    (order_id, customer_id, program_code, referral_source, amount, currency, tax,
      source_page, ip_country, user_agent, buyer_document_type, buyer_document_number, buyer_company_name)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

export const insertOrder = async (db: D1Database, record: NewOrder): Promise<void> => {
  await db
    .prepare(INSERT_SQL)
    .bind(
      record.orderId,
      record.customerId,
      record.programCode,
      record.referralSource,
      record.amount,
      record.currency,
      record.tax,
      record.sourcePage,
      record.ipCountry,
      record.userAgent,
      record.buyer?.documentType ?? null,
      record.buyer?.documentNumber ?? null,
      record.buyer?.companyName ?? null
    )
    .run();
};

const SELECT_SQL = `
  SELECT o.id, o.order_id AS orderId, o.customer_id AS customerId, o.program_code AS programCode,
         o.status, o.amount, o.currency, o.bold_transaction_id AS boldTransactionId,
         o.payment_method AS paymentMethod, o.created_at AS createdAt, o.confirmed_at AS confirmedAt,
         o.referral_source AS referralSource,
         o.buyer_document_type AS buyerDocumentType, o.buyer_document_number AS buyerDocumentNumber,
         o.buyer_company_name AS buyerCompanyName,
         c.full_name AS fullName, c.email
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  WHERE o.order_id = ?
`;

type OrderRow = Pick<Order,
  'id' | 'orderId' | 'customerId' | 'programCode' | 'status' | 'amount' | 'currency' |
  'boldTransactionId' | 'paymentMethod' | 'createdAt' | 'confirmedAt' | 'referralSource'
> & {
  fullName: string;
  email: string;
  buyerDocumentType: Buyer['documentType'] | null;
  buyerDocumentNumber: string | null;
  buyerCompanyName: string | null;
};

export const findOrderByOrderId = async (db: D1Database, orderId: string) => {
  const row = await db.prepare(SELECT_SQL).bind(orderId).first<OrderRow>();
  if (!row) return null;

  const { buyerDocumentType, buyerDocumentNumber, buyerCompanyName, ...order } = row;
  const buyer: Buyer | null =
    buyerDocumentType && buyerDocumentNumber
      ? { documentType: buyerDocumentType, documentNumber: buyerDocumentNumber, companyName: buyerCompanyName }
      : null;
  return { ...order, buyer };
};

const APPLY_SQL = `
  UPDATE orders
  SET status = ?2,
      bold_transaction_id = COALESCE(?3, bold_transaction_id),
      payment_method = COALESCE(?4, payment_method),
      confirmed_at = CASE
        WHEN ?2 IN ('approved', 'rejected', 'failed', 'voided')
          THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        ELSE confirmed_at
      END
  WHERE order_id = ?1
    AND (status <> 'approved' OR ?2 = 'voided')
    AND NOT (status = 'voided' AND ?2 = 'voided')
`;

export type OrderTransition = 'approved' | 'voided';

export const applyOrderPayment = async (
  db: D1Database,
  orderId: string,
  payment: { status: OrderStatus; transactionId?: string | null; paymentMethod?: string | null }
): Promise<{ transition: OrderTransition | null }> => {
  const { meta } = await db
    .prepare(APPLY_SQL)
    .bind(orderId, payment.status, payment.transactionId ?? null, payment.paymentMethod ?? null)
    .run();

  const changed = meta.changes > 0;
  if (changed && (payment.status === 'approved' || payment.status === 'voided')) return { transition: payment.status };
  return { transition: null };
};

const ENROLLED_SQL = `
  SELECT 1 AS enrolled
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  WHERE c.email = ? AND o.program_code = ? AND o.status = 'approved'
  LIMIT 1
`;

export const isEnrolled = async (db: D1Database, email: string, programCode: string): Promise<boolean> =>
  (await db.prepare(ENROLLED_SQL).bind(normalizeEmail(email), programCode).first()) !== null;
