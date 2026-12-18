-- Prevent an online payment from being imported into the sales ledger twice.
-- POS payment references are unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS idx_sale_payments_online_reference
ON sale_payments(reference)
WHERE reference LIKE 'ONLINE-PAYMENT-%';