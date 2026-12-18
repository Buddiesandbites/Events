-- Make one pack the minimum order quantity for every existing product.
-- Safe to run more than once; new products already default to MOQ 1.
UPDATE products SET moq = 1 WHERE moq IS NULL OR moq <> 1;
