CREATE VIEW manual_invoices AS
SELECT
  o.order_id               AS order_id,
  o.status                 AS status,
  o.confirmed_at           AS confirmed_at,
  o.program_code           AS program_code,
  p.description            AS program_description,
  o.amount                 AS amount,
  o.currency               AS currency,
  o.payment_method         AS payment_method,
  c.full_name              AS customer_name,
  c.email                  AS customer_email,
  c.phone_e164             AS customer_phone,
  o.buyer_document_type    AS buyer_document_type,
  o.buyer_document_number  AS buyer_document_number,
  o.buyer_company_name     AS buyer_company_name,
  CASE
    WHEN o.buyer_document_type IS NULL THEN 'Consumidor final'
    ELSE coalesce(o.buyer_company_name, c.full_name)
  END                      AS bill_to
FROM orders o
JOIN customers c ON c.id = o.customer_id
LEFT JOIN programs p ON p.code = o.program_code
WHERE o.status IN ('approved', 'voided')
ORDER BY o.confirmed_at, o.id;
