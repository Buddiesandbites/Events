-- Prevent duplicate product lines within the same sale.
CREATE UNIQUE INDEX IF NOT EXISTS idx_sale_items_sale_product
ON sale_items(sale_id, product_id)
WHERE product_id IS NOT NULL;
