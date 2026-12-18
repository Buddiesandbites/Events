
$ErrorActionPreference = 'Stop'

$path = 'src\worker.js'
$marker = "    } else if (k === 'product') {"

$insert = @'
    } else if (k === 'pos-payment') {
      const saleId = String(b.sale_id || b.id || '').trim();
      const requestId = String(b.request_id || '').trim();
      const method = String(b.method || '').trim().toUpperCase();
      const amountText = String(b.amount ?? '').trim();

      if (!saleId) return J({ error: 'Sale ID is required' }, 400);
      if (!/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) {
        return J({ error: 'Invalid payment request ID' }, 400);
      }
      if (!['CASH', 'UPI', 'CARD'].includes(method)) {
        return J({ error: 'Payment method must be CASH, UPI or CARD' }, 400);
      }
      if (!/^\d+(?:\.\d{1,2})?$/.test(amountText)) {
        return J({ error: 'Enter a valid amount with up to 2 decimal places' }, 400);
      }

      const amountPaise = Math.round(Number(amountText) * 100);
      const amount = amountPaise / 100;

      if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
        return J({ error: 'Payment must be at least 0.01' }, 400);
      }

      const reference = 'POS-PAYMENT-' + requestId;
      const sale = await one(
        "SELECT * FROM sales WHERE id=? AND source='POS'",
        saleId
      );

      if (!sale) return J({ error: 'POS sale not found' }, 404);

      const existing = await one(
        'SELECT sale_id,amount,method FROM sale_payments WHERE reference=?',
        reference
      );

      if (existing) {
        if (
          existing.sale_id !== saleId ||
          Math.round(Number(existing.amount) * 100) !== amountPaise ||
          existing.method !== method
        ) {
          return J({ error: 'Request ID already used with different payment details' }, 409);
        }

        const current = await one(
          'SELECT id,invoice_no,total,paid,due,payment_status FROM sales WHERE id=?',
          saleId
        );

        return J({ ok: 1, duplicate: true, sale: current });
      }

      if (sale.status !== 'COMPLETED') {
        return J({ error: 'Payments are not allowed for cancelled or returned sales' }, 409);
      }

      const batch = [
        q(
          `INSERT INTO sale_payments(sale_id,amount,method,reference,created)
           SELECT ?,?,?,?,?
           WHERE ? <=
             COALESCE(
               (SELECT CAST(ROUND(total*100) AS INTEGER)
                FROM sales WHERE id=? AND source='POS' AND status='COMPLETED'),0
             )
             - COALESCE(
               (SELECT CAST(ROUND(SUM(amount)*100) AS INTEGER)
                FROM sale_payments WHERE sale_id=?),0
             )
           AND NOT EXISTS (
             SELECT 1 FROM sale_payments WHERE reference=?
           )`,
          saleId, amount, method, reference, now(),
          amountPaise, saleId, saleId, reference
        ),
        q(
          `UPDATE sales
           SET paid = (
                 SELECT CAST(ROUND(COALESCE(SUM(amount),0)*100) AS INTEGER)/100.0
                 FROM sale_payments WHERE sale_id=?
               ),
               due = MAX(0,
                 CAST(ROUND(total*100) AS INTEGER)/100.0 -
                 (SELECT CAST(ROUND(COALESCE(SUM(amount),0)*100) AS INTEGER)/100.0
                  FROM sale_payments WHERE sale_id=?)
               ),
               payment_status = CASE
                 WHEN (SELECT COALESCE(SUM(CAST(ROUND(amount*100) AS INTEGER)),0)
                       FROM sale_payments WHERE sale_id=?)
                      >= CAST(ROUND(total*100) AS INTEGER)
                   THEN 'PAID'
                 WHEN (SELECT COALESCE(SUM(CAST(ROUND(amount*100) AS INTEGER)),0)
                       FROM sale_payments WHERE sale_id=?) > 0
                   THEN 'PARTIAL'
                 ELSE 'UNPAID'
               END
           WHERE id=? AND source='POS'`,
          saleId, saleId, saleId, saleId, saleId
        )
      ];

      let result;

      try {
        result = await D.batch(batch);
      } catch (e) {
        const raced = await one(
          'SELECT sale_id,amount,method FROM sale_payments WHERE reference=?',
          reference
        );

        if (!raced) throw e;

        if (
          raced.sale_id !== saleId ||
          Math.round(Number(raced.amount) * 100) !== amountPaise ||
          raced.method !== method
        ) {
          return J({ error: 'Request ID already used with different payment details' }, 409);
        }

        const current = await one(
          'SELECT id,invoice_no,total,paid,due,payment_status FROM sales WHERE id=?',
          saleId
        );

        return J({ ok: 1, duplicate: true, sale: current });
      }

      if (!(result[0]?.meta?.changes > 0)) {
        return J({ error: 'Payment exceeds the outstanding balance or sale is unavailable' }, 409);
      }

      const updatedSale = await one(
        'SELECT id,invoice_no,total,paid,due,payment_status FROM sales WHERE id=?',
        saleId
      );

      return J({
        ok: 1,
        duplicate: false,
        sale: updatedSale
      });
'@

if (!(Test-Path $path)) {
  throw "Worker file not found. No changes made."
}

$source = [IO.File]::ReadAllText((Resolve-Path $path))

if (([regex]::Matches($source, [regex]::Escape($marker))).Count -ne 1) {
  throw "Insertion marker is not unique. No changes made."
}

if ($source.Contains("k === 'pos-payment'")) {
  throw "POS payment endpoint already exists. No changes made."
}

$backup = "backup-pos-payment-patch-" + (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Path $backup | Out-Null
Copy-Item $path (Join-Path $backup 'worker.js')

$updated = $source.Replace($marker, $insert + "`r`n" + $marker)

[IO.File]::WriteAllText(
  (Resolve-Path $path),
  $updated,
  [Text.UTF8Encoding]::new($false)
)

Write-Host "POS payment endpoint inserted."
Write-Host "Fresh backup:" $backup
Write-Host "Worker size:" (Get-Item $path).Length
