CREATE TABLE email_messages_next (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id            TEXT NOT NULL REFERENCES orders (order_id),
  customer_id         INTEGER NOT NULL REFERENCES customers (id),
  program_code        TEXT NOT NULL,
  kind                TEXT NOT NULL CHECK (kind IN ('confirmation', 'recovery', 'invoice')),
  template_id         INTEGER NOT NULL,
  provider_message_id TEXT,
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  attempts            INTEGER NOT NULL DEFAULT 0,
  last_error          TEXT,
  sent_at             TEXT,
  includes_invoice    INTEGER NOT NULL DEFAULT 0 CHECK (includes_invoice IN (0, 1)),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (order_id, kind)
);

INSERT INTO email_messages_next
  (id, order_id, customer_id, program_code, kind, template_id, provider_message_id, status, attempts,
   last_error, sent_at, created_at, updated_at)
SELECT id, order_id, customer_id, program_code, kind, template_id, provider_message_id, status, attempts,
       last_error, sent_at, created_at, updated_at
FROM email_messages;

DROP TABLE email_messages;

ALTER TABLE email_messages_next RENAME TO email_messages;

CREATE UNIQUE INDEX ux_email_messages_recovery
  ON email_messages (customer_id, program_code)
  WHERE kind = 'recovery';

CREATE INDEX idx_email_messages_status ON email_messages (status, kind, updated_at);
