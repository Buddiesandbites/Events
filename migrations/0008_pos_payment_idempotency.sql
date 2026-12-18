-- POS payment request idempotency.
-- Each POS collection reference can be recorded only once.
CREATE UNIQUE INDEX IF NOT EXISTS idx_sale_payments_pos_reference
ON sale_payments(reference)
WHERE reference LIKE 'POS-PAYMENT-%';
