$ErrorActionPreference = 'Stop'

$p = 'src\worker.js'
$s = [System.IO.File]::ReadAllText((Resolve-Path $p))

$marker = "    if (k === 'pos-sale') {"

$insert = @'
    if (k === 'pos-sales') {
      const sales = await all(
        `SELECT id,source,store_id,invoice_no,invoice_date,invoice_mode,
                customer_id,customer_name,customer_phone,customer_address,
                customer_gstin,subtotal,discount,taxable,gst_amount,total,
                paid,due,payment_status,status,store_name_snapshot,
                store_legal_name_snapshot,store_parent_brand_snapshot,
                store_address_snapshot,store_phone_snapshot,
                store_email_snapshot,store_gstin_snapshot,created,updated
         FROM sales
         WHERE source='POS'
         ORDER BY created DESC
         LIMIT 50`
      );

      if (!sales.length) {
        return J({ sales: [], items: [], payments: [] });
      }

      const ids = sales.map(s => s.id);
      const marks = ids.map(() => '?').join(',');

      const items = await all(
        `SELECT id,sale_id,product_id,product_name,quantity,
                unit_rate,discount,tax_rate,taxable,tax_amount,line_total
         FROM sale_items
         WHERE sale_id IN (${marks})
         ORDER BY id`,
        ...ids
      );

      const payments = await all(
        `SELECT id,sale_id,amount,method,reference,created
         FROM sale_payments
         WHERE sale_id IN (${marks})
         ORDER BY id`,
        ...ids
      );

      return J({ sales, items, payments });
    } else if (k === 'pos-sale') {
'@

$count = ([regex]::Matches($s, [regex]::Escape($marker))).Count

if ($count -ne 1) {
    throw "Expected exactly one insertion marker. Found: $count"
}

$updated = $s.Replace($marker, $insert.TrimEnd())

if ($updated -eq $s) {
    throw 'No changes made.'
}

[System.IO.File]::WriteAllText(
    (Resolve-Path $p),
    $updated,
    (New-Object System.Text.UTF8Encoding($false))
)

Write-Host 'POS sales endpoint inserted successfully.'