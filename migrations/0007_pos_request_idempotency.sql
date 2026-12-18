-- POS request idempotency: one POS sale per client request.
ALTER TABLE sales ADD COLUMN pos_request_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_pos_request ON sales(pos_request_id) WHERE pos_request_id IS NOT NULL;
