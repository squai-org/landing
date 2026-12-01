UPDATE program_prices
SET amount = 148
WHERE program_code = 'squai-one'
  AND currency = 'USD'
  AND amount = 147
  AND valid_from < '2027-01-01T05:00:00.000Z';
