import type { InvoiceStatus } from '../lib/events';

export type DocumentKind = 'invoice' | 'credit_note';

export interface ElectronicDocumentRecord {
  id: number;
  orderId: string;
  kind: DocumentKind;
  prefix: string;
  number: number;
  cufe: string | null;
  status: InvoiceStatus;
  trackId: string | null;
  attempts: number;
  issuedAt: string;
}

const SEED_SEQUENCE_SQL = `
  INSERT INTO document_sequences (prefix, next_number)
  VALUES (?1, ?2)
  ON CONFLICT (prefix) DO UPDATE
    SET next_number = max(next_number, excluded.next_number),
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
`;

const CLAIM_NUMBER_SQL = `
  INSERT INTO electronic_documents (order_id, kind, prefix, number, issued_at)
  SELECT ?1, ?2, prefix, next_number, ?3
  FROM document_sequences
  WHERE prefix = ?4 AND next_number <= ?5
  ON CONFLICT DO NOTHING
`;

const ADVANCE_SEQUENCE_SQL = `
  UPDATE document_sequences
  SET next_number = next_number + 1,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE prefix = ?1
    AND EXISTS (
      SELECT 1 FROM electronic_documents d
      WHERE d.prefix = document_sequences.prefix AND d.number = document_sequences.next_number
    )
`;

const FIND_SQL = `
  SELECT id, order_id AS orderId, kind, prefix, number, cufe, status, track_id AS trackId,
         attempts, issued_at AS issuedAt
  FROM electronic_documents
  WHERE order_id = ? AND kind = ?
`;

export const findDocument = (db: D1Database, orderId: string, kind: DocumentKind) =>
  db.prepare(FIND_SQL).bind(orderId, kind).first<ElectronicDocumentRecord>();

export const claimDocument = async (
  db: D1Database,
  claim: { orderId: string; kind: DocumentKind; prefix: string; from: number; to: number; issuedAt: Date },
): Promise<ElectronicDocumentRecord | null> => {
  await db.batch([
    db.prepare(SEED_SEQUENCE_SQL).bind(claim.prefix, claim.from),
    db.prepare(CLAIM_NUMBER_SQL).bind(claim.orderId, claim.kind, claim.issuedAt.toISOString(), claim.prefix, claim.to),
    db.prepare(ADVANCE_SEQUENCE_SQL).bind(claim.prefix),
  ]);

  return findDocument(db, claim.orderId, claim.kind);
};

const RECORD_SQL = `
  UPDATE electronic_documents
  SET status = ?2,
      cufe = COALESCE(?3, cufe),
      track_id = COALESCE(?4, track_id),
      errors = ?5,
      attempts = attempts + ?6,
      updated_at = ?7
  WHERE id = ?1
`;

export const ERRORS_MAX_LENGTH = 2000;

export const recordDocumentState = async (
  db: D1Database,
  id: number,
  state: { status: InvoiceStatus; cufe?: string | null; trackId?: string | null; errors: string[]; countsAttempt: boolean },
  now: Date,
): Promise<void> => {
  const errors = state.errors.length > 0 ? state.errors.join('\n').slice(0, ERRORS_MAX_LENGTH) : null;
  await db
    .prepare(RECORD_SQL)
    .bind(id, state.status, state.cufe ?? null, state.trackId ?? null, errors, state.countsAttempt ? 1 : 0, now.toISOString())
    .run();
};

const RETRY_SQL = `
  SELECT id, order_id AS orderId, kind, prefix, number, cufe, status, track_id AS trackId,
         attempts, issued_at AS issuedAt
  FROM electronic_documents
  WHERE kind = 'invoice'
    AND status IN ('pending', 'sent')
    AND prefix = ?1
    AND updated_at <= ?2
  ORDER BY issued_at
  LIMIT ?3
`;

export const findDocumentsToRetry = async (
  db: D1Database,
  filter: { prefix: string; untouchedSince: Date; limit: number },
): Promise<ElectronicDocumentRecord[]> =>
  (
    await db
      .prepare(RETRY_SQL)
      .bind(filter.prefix, filter.untouchedSince.toISOString(), filter.limit)
      .all<ElectronicDocumentRecord>()
  ).results;

const CLAIM_STUCK_SQL = `
  UPDATE electronic_documents
  SET stuck_alerted_at = ?2
  WHERE status IN ('pending', 'sent')
    AND issued_at <= ?1
    AND stuck_alerted_at IS NULL
  RETURNING order_id AS orderId, kind, prefix, number, cufe, status
`;

export const claimStuckDocuments = async (db: D1Database, issuedBefore: Date, now: Date) =>
  (
    await db
      .prepare(CLAIM_STUCK_SQL)
      .bind(issuedBefore.toISOString(), now.toISOString())
      .all<Pick<ElectronicDocumentRecord, 'orderId' | 'kind' | 'prefix' | 'number' | 'cufe' | 'status'>>()
  ).results;
