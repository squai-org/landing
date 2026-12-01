CREATE TABLE document_sequences (
  prefix TEXT PRIMARY KEY,
  next_number INTEGER NOT NULL CHECK (next_number >= 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE electronic_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders(order_id),
  kind TEXT NOT NULL CHECK (kind IN ('invoice', 'credit_note')),
  prefix TEXT NOT NULL,
  number INTEGER NOT NULL,
  cufe TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'accepted', 'rejected')),
  track_id TEXT,
  errors TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  issued_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (prefix, number),
  UNIQUE (order_id, kind)
);

CREATE INDEX electronic_documents_status ON electronic_documents (status, issued_at);
