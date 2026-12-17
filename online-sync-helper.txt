  // ---------- online order -> unified sales ledger ----------
  const syncOnlineOrder = async orderId => {
    const o = await one(
      'SELECT * FROM orders WHERE id=?',
      orderId
    );
    if (!o) throw new Error('Online order not found');

    const items = JSON.parse(o.items || '[]');

    if (!Array.isArray(items) || !items.length) {
      throw new Error('Online order has no valid items');
    }

    const totals = money(o);
    const created = o.created || now();
    const invoiceDate = o.day || day();

    let sale = await one(
      'SELECT id FROM sales WHERE online_order_id=?',
      orderId
    );

    let saleId;

    if (sale) {
      saleId = sale.id;
    } else {
      const store = await one(
        `SELECT s.*, bs.seller_gstin
         FROM stores s
         JOIN billing_settings bs
           ON bs.default_store_id=s.id
         WHERE bs.id=1 AND s.active=1`
      );

      if (!store) {
        throw new Error('No active billing branch configured');
      }

      // Atomically reserve a unique invoice number.
      const allocation = await q(
        `UPDATE stores
         SET next_invoice_no=next_invoice_no+1,
             updated=?
         WHERE id=? AND active=1
         RETURNING next_invoice_no-1 AS allocated_no`,
        now(), store.id
      ).first();

      if (!allocation) {
        throw new Error('Could not allocate invoice number');
      }

      const invoiceNo =
        store.invoice_prefix + '-' +
        String(allocation.allocated_no).padStart(5, '0');

      saleId = id('SAL');

      await run(
        `INSERT INTO sales (
          id,source,online_order_id,store_id,invoice_no,
          invoice_date,invoice_mode,customer_id,
          customer_name,customer_phone,customer_address,
          customer_gstin,subtotal,discount,taxable,
          gst_amount,total,paid,due,payment_status,status,
          store_name_snapshot,store_legal_name_snapshot,
          store_parent_brand_snapshot,store_address_snapshot,
          store_phone_snapshot,store_email_snapshot,
          store_gstin_snapshot,created,updated
        )
        SELECT
          ?, 'ONLINE', ?, ?, ?, ?,
          'ONLINE_GST_CALCULATED', ?, ?, ?, ?, ?,
          ?, 0, ?, ?, ?, 0, ?, 'UNPAID', 'COMPLETED',
          ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (
          SELECT 1 FROM sales WHERE online_order_id=?
        )`,
        saleId, orderId, store.id, invoiceNo, invoiceDate,
        o.user_id || null,
        o.name || '',
        o.phone || '',
        o.bill || '',
        o.gstin || '',
        totals.taxable,
        totals.taxable,
        totals.gst,
        totals.total,
        totals.total,
        store.name,
        store.legal_name,
        store.parent_brand,
        store.address,
        store.phone,
        store.email,
        store.seller_gstin || '',
        created,
        now(),
        orderId
      );

      // Another request may have created this sale first.
      sale = await one(
        'SELECT id FROM sales WHERE online_order_id=?',
        orderId
      );

      if (!sale) {
        throw new Error('Online sale creation failed');
      }

      saleId = sale.id;
    }

    // Insert missing item rows without duplicating existing rows.
    for (const x of items) {
      const qty = Number(x.qty);
      const rate = Number(x.rate);
      const gst = Number(x.gst ?? 0);
      const productId =
        x.id == null ? null : Number(x.id);

      if (
        !Number.isInteger(qty) || qty <= 0 ||
        !Number.isFinite(rate) || rate < 0 ||
        !Number.isFinite(gst) || gst < 0
      ) {
        throw new Error('Invalid online sale item');
      }

      const taxable = +(qty * rate).toFixed(2);
      const tax = +(taxable * gst / 100).toFixed(2);
      const lineTotal = +(taxable + tax).toFixed(2);

      await run(
        `INSERT INTO sale_items (
          sale_id,product_id,product_name,quantity,
          unit_rate,discount,tax_rate,taxable,
          tax_amount,line_total
        )
        SELECT ?,?,?,?,?,0,?,?,?,?
        WHERE EXISTS (
          SELECT 1 FROM sales WHERE id=?
        )
        AND NOT EXISTS (
          SELECT 1 FROM sale_items
          WHERE sale_id=? AND product_id IS ?
        )`,
        saleId,
        productId,
        x.name || '',
        qty,
        rate,
        gst,
        taxable,
        tax,
        lineTotal,
        saleId,
        saleId,
        productId
      );
    }

    // Import all existing online payments idempotently.
    const payments = await all(
      `SELECT id,amount,created
       FROM payments
       WHERE order_id=?
       ORDER BY id`,
      orderId
    );

    for (const payment of payments) {
      const reference = 'ONLINE-PAYMENT-' + payment.id;

      await run(
        `INSERT INTO sale_payments (
          sale_id,amount,method,reference,created
        )
        SELECT ?,?,?,?,?
        WHERE EXISTS (
          SELECT 1 FROM sales WHERE id=?
        )
        AND NOT EXISTS (
          SELECT 1 FROM sale_payments WHERE reference=?
        )`,
        saleId,
        payment.amount,
        'ONLINE',
        reference,
        payment.created || created,
        saleId,
        reference
      );
    }

    // Recalculate payment totals from the unified payment ledger.
    const paymentTotal = await one(
      `SELECT COALESCE(SUM(amount),0) AS paid
       FROM sale_payments
       WHERE sale_id=?`,
      saleId
    );

    const paidAmount = +Number(paymentTotal.paid || 0).toFixed(2);

    if (paidAmount > totals.total + 0.01) {
      throw new Error('Online payments exceed sale total');
    }

    const dueAmount = Math.max(
      0,
      +(totals.total - paidAmount).toFixed(2)
    );

    const paymentStatus =
      paidAmount <= 0 ? 'UNPAID' :
      dueAmount <= 0.01 ? 'PAID' : 'PARTIAL';

    await run(
      `UPDATE sales SET
        paid=?,
        due=?,
        payment_status=?,
        status=CASE
          WHEN ?='Cancelled' THEN 'CANCELLED'
          WHEN status IN ('PARTIALLY_RETURNED','RETURNED')
            THEN status
          ELSE 'COMPLETED'
        END,
        updated=?
       WHERE id=?`,
      paidAmount,
      dueAmount,
      paymentStatus,
      o.status,
      now(),
      saleId
    );

    return saleId;
  };