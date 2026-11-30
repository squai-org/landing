ALTER TABLE orders ADD COLUMN buyer_document_type TEXT
  CHECK (buyer_document_type IN ('cc', 'ce', 'nit', 'passport', 'foreign_id', 'foreign_nit'));

ALTER TABLE orders ADD COLUMN buyer_document_number TEXT
  CHECK ((buyer_document_number IS NULL) = (buyer_document_type IS NULL));

ALTER TABLE orders ADD COLUMN buyer_company_name TEXT
  CHECK ((buyer_company_name IS NOT NULL) = (buyer_document_type IS 'nit'));
