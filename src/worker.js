// Events by Buddies & Bites - API on Cloudflare Workers + D1.
// Public routes expose only retail data. Bulk and purchase prices, other customers' data and
// all admin actions stay server-side and need the ADMIN_TOKEN secret.
const GS = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: {
  'content-type': 'application/json',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
  'access-control-allow-headers': 'Authorization,Content-Type'
} });
const now = () => new Date().toISOString();
const day = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10); // India time (UTC+5:30)
const id = p => p + '-' + crypto.randomUUID().slice(0, 6).toUpperCase();
const hx = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const pbk = async (pw, salt) => {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hx(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, k, 256));
};
const money = o => {
  let b = 0, t = 0;
  for (const x of JSON.parse(o.items)) { const v = x.qty * x.rate; b += v; t += v * x.gst / 100; }
  return { taxable: +b.toFixed(2), gst: +t.toFixed(2), total: +(b + t).toFixed(2) };
};

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (!u.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
      'access-control-allow-headers': 'Authorization,Content-Type',
      'access-control-max-age': '86400'
    } });
    try { return await route(req, env, u); } catch (e) { console.error('WORKER ERROR:', e?.stack || e); return J({ error: 'Server error' }, 500); }
  }
};

async function route(req, env, u) {
  const p = u.pathname, m = req.method, D = env.DB;
  const q = (s, ...a) => D.prepare(s).bind(...a);
  const all = async (s, ...a) => (await q(s, ...a).all()).results;
  const one = (s, ...a) => q(s, ...a).first();
  const run = (s, ...a) => q(s, ...a).run();
  const b = m === 'GET' ? {} : await req.json().catch(() => ({}));
  const tok = (req.headers.get('authorization') || '').replace('Bearer ', '');
  let a = {};
  if (tok) {
    if (await one("SELECT token FROM admin_sessions WHERE token=? AND julianday(created)>julianday('now','-12 hours')", tok)) a = { admin: true };
    else { const x = await one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?', tok); if (x) a = { user: x }; }
  }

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
  // Admin credentials are checked only on the server. The long-lived ADMIN_TOKEN
  // is exchanged for a random session token and must never be embedded in frontend code.
  if (p === '/api/admin/login' && m === 'POST') {
    if (!env.ADMIN_TOKEN) return J({ error: 'Admin access is not configured' }, 503);
    if (!b.password || b.password !== env.ADMIN_TOKEN) return J({ error: 'Incorrect admin password' }, 401);
    const token = crypto.randomUUID() + crypto.randomUUID();
    await run('INSERT INTO admin_sessions(token,created) VALUES(?,?)', token, now());
    return J({ token });
  }
  if (p === '/api/admin/logout' && m === 'POST') {
    if (tok) await run('DELETE FROM admin_sessions WHERE token=?', tok);
    return J({ ok: 1 });
  }
  const session = async uid => {
    const t = crypto.randomUUID() + crypto.randomUUID();
    await run('INSERT INTO sessions VALUES(?,?,?)', t, uid, now());
    return { token: t, user: await one('SELECT id,name,phone,gstin,ship,bill,bulk FROM users WHERE id=?', uid) };
  };

  // ---------- public ----------
  if (p === '/api/store') return J({
    products: await all('SELECT id,name,cat,emoji,retail,mrp,moq,stock,gst FROM products WHERE hidden=0'),
    offers: await all('SELECT id,title,code,pct FROM offers WHERE active=1'),
    posters: await all('SELECT id,title,src FROM posters'),
    visitors: (await one("SELECT n FROM visits WHERE day=? AND kind='f'", day()))?.n || 0
  });
  if (p === '/api/visit' && m === 'POST') {
    const k = a.admin && b.kind === 'b' ? 'b' : 'f';
    await run('INSERT INTO visits(day,kind,n) VALUES(?,?,1) ON CONFLICT(day,kind) DO UPDATE SET n=n+1', day(), k);
    return J({ ok: 1 });
  }
  if (p === '/api/signup' && m === 'POST') {
    const g = (b.gstin || '').toUpperCase();
    if (!b.name || !b.phone || !b.ship || (b.password || '').length < 6) return J({ error: 'Enter name, phone, address and a 6+ character password' }, 400);
    if (g && !GS.test(g)) return J({ error: 'Enter a valid 15-character GST number or leave it blank' }, 400);
    if (await one('SELECT 1 x FROM users WHERE phone=?', b.phone)) return J({ error: 'This phone number already has an account' }, 409);
    const salt = crypto.randomUUID(), uid = id('C');
    await run('INSERT INTO users(id,name,phone,salt,hash,gstin,ship,bill,bulk,created) VALUES(?,?,?,?,?,?,?,?,0,?)', uid, b.name, b.phone, salt, await pbk(b.password, salt), g, b.ship, b.bill || b.ship, now());
    return J(await session(uid));
  }
  if (p === '/api/login' && m === 'POST') {
    const r = await one('SELECT * FROM users WHERE phone=?', b.phone || '');
    if (!r || r.hash !== await pbk(b.password || '', r.salt)) return J({ error: 'Phone or password is incorrect' }, 401);
    return J(await session(r.id));
  }
  if (p === '/api/tickets' && m === 'POST') {
    if (!b.message) return J({ error: 'Describe your issue' }, 400);
    const t = id('TKT');
    await run('INSERT INTO tickets VALUES(?,?,?,?,?,?,?,?,?)', t, a.user?.id || null, b.name || a.user?.name || '', b.contact || a.user?.phone || '', b.topic || 'Other', b.orderId || '', 'Open', JSON.stringify([{ f: 'c', t: b.message, at: now() }]), now());
    return J({ id: t });
  }
  if (p === '/api/ticket' && m === 'GET') {
    const r = await one('SELECT id,user_id,contact,topic,status,thread FROM tickets WHERE id=?', (u.searchParams.get('id') || '').toUpperCase());
    if (!r) return J({ error: 'Not found' }, 404);
    if (!a.admin && (a.user ? r.user_id !== a.user.id : (r.user_id !== null || !u.searchParams.get('contact') || String(u.searchParams.get('contact')).trim().toLowerCase() !== String(r.contact || '').trim().toLowerCase()))) return J({ error: 'Not allowed' }, 403);
    const { contact, ...ticket } = r;
    return J({ ...ticket, thread: JSON.parse(r.thread) });
  }
  if (p === '/api/ticket-reply' && m === 'POST') {
    const r = await one('SELECT user_id,contact,thread,status FROM tickets WHERE id=?', b.id);
    if (!r) return J({ error: 'Not found' }, 404);
    if (!a.admin && (a.user ? r.user_id !== a.user.id : (r.user_id !== null || !b.contact || String(b.contact).trim().toLowerCase() !== String(r.contact || '').trim().toLowerCase()))) return J({ error: 'Not allowed' }, 403);
    if (!b.text) return J({ error: 'Enter a reply' }, 400);
    const th = JSON.parse(r.thread); th.push({ f: 'c', t: b.text, at: now() });
    await run('UPDATE tickets SET thread=?,status=? WHERE id=?', JSON.stringify(th), r.status === 'Resolved' ? 'Open' : r.status, b.id);
    return J({ ok: 1 });
  }

  // ---------- signed-in customer ----------
  if (p === '/api/me') {
    const U = a.user; if (!U) return J({ error: 'Sign in' }, 401);
    if (m === 'PUT') {
      const g = (b.gstin || '').toUpperCase();
      if (g && !GS.test(g)) return J({ error: 'Enter a valid 15-character GST number or leave it blank' }, 400);
      await run('UPDATE users SET gstin=?,ship=?,bill=? WHERE id=?', g, b.ship || U.ship, b.bill || U.bill, U.id);
    }
    const pay = {}; for (const r of await all('SELECT order_id,SUM(amount) s FROM payments GROUP BY order_id')) pay[r.order_id] = r.s;
    const orders = (await all('SELECT * FROM orders WHERE user_id=? ORDER BY created DESC', U.id)).map(o => ({
      id: o.id, day: o.day, status: o.status, bulk: !!o.bulk, gstin: o.gstin, ship: o.ship, bill: o.bill,
      items: JSON.parse(o.items).map(x => ({ id: x.id, name: x.name, qty: x.qty, rate: x.rate, retail: x.retail, gst: x.gst })), ...money(o), paid: pay[o.id] || 0
    }));
    return J({
      user: await one('SELECT id,name,phone,gstin,ship,bill,bulk FROM users WHERE id=?', U.id), orders,
      tickets: (await all('SELECT id,topic,status,thread FROM tickets WHERE user_id=?', U.id)).map(t => ({ ...t, thread: JSON.parse(t.thread) })),
      enquiries: await all('SELECT id,message,status FROM enquiries WHERE user_id=?', U.id)
    });
  }
  if (p === '/api/orders' && m === 'POST') {
    const U = a.user; if (!U) return J({ error: 'Sign in to place an order' }, 401);
    const g = (b.gstin || '').toUpperCase();
    if (g && !GS.test(g)) return J({ error: 'Enter a valid 15-character GST number or leave it blank' }, 400);
    if (!b.ship || !b.bill) return J({ error: 'Shipping and billing addresses are required' }, 400);
    // Merge duplicate cart lines and reject invalid quantities before checking stock.
    const requested = new Map();
    for (const l of Array.isArray(b.items) ? b.items : []) {
      const pid = Number(l.id), qty = Number(l.qty);
      if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(qty) || qty <= 0) return J({ error: 'Invalid product or quantity' }, 400);
      requested.set(pid, (requested.get(pid) || 0) + qty);
    }
    const items = [];
    for (const [pid, n] of requested) {
      const r = await one('SELECT * FROM products WHERE id=? AND hidden=0', pid);
      if (!r || n < r.moq || n > r.stock) return J({ error: `Check the quantity for ${r ? r.name : 'an item'}` }, 400);
      // Bulk rate is applied here, on the server, only for customers approved as bulk buyers.
      items.push({ id: r.id, name: r.name, qty: n, rate: U.bulk && r.bulk > 0 ? r.bulk : r.retail, retail: r.retail, gst: r.gst });
    }
    if (!items.length) return J({ error: 'Your cart is empty' }, 400);
    const oid = id('ORD');
    // The order insert rechecks every stock quantity inside the same D1 batch transaction.
    // If another checkout consumed stock after the read above, no order or stock update occurs.
    const stockGuard = items.map(() => 'EXISTS (SELECT 1 FROM products WHERE id=? AND hidden=0 AND stock>=?)').join(' AND ');
    const guardArgs = items.flatMap(x => [x.id, x.qty]);
    const batch = await D.batch([
      q(`INSERT INTO orders(id,user_id,name,phone,gstin,ship,bill,bulk,items,status,day,created)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${stockGuard}`,
        oid, U.id, U.name, U.phone, g, b.ship, b.bill, U.bulk ? 1 : 0, JSON.stringify(items), 'New', day(), now(), ...guardArgs),
      ...items.map(x => q('UPDATE products SET stock=stock-? WHERE id=? AND EXISTS (SELECT 1 FROM orders WHERE id=?)', x.qty, x.id, oid)),
      q('UPDATE users SET gstin=?,ship=?,bill=? WHERE id=? AND EXISTS (SELECT 1 FROM orders WHERE id=?)', g, b.ship, b.bill, U.id, oid)
    ]);
    if (!batch[0]?.meta?.changes) return J({ error: 'Stock changed while placing your order. Please refresh your cart and try again.' }, 409);
    try { await syncOnlineOrder(oid); } catch (e) { console.error('Online billing sync failed:', e); }
    return J({ id: oid });
  }
  if (p === '/api/enquiries' && m === 'POST') {
    if (!a.user) return J({ error: 'Sign in to send an enquiry' }, 401);
    if (!b.message) return J({ error: 'Tell us what you need' }, 400);
    const e = id('ENQ');
    await run('INSERT INTO enquiries VALUES(?,?,?,?,?,?,?)', e, a.user.id, a.user.name, a.user.phone, b.message, 'Pending', now());
    return J({ id: e });
  }

  // ---------- admin (needs ADMIN_TOKEN) ----------
  if (p.startsWith('/api/admin/')) {
    if (!a.admin) return J({ error: 'Not allowed' }, 403);
    if (p === '/api/admin/all') return J({
      products: await all('SELECT * FROM products'),
      orders: (await all('SELECT * FROM orders ORDER BY created DESC')).map(o => ({ ...o, items: JSON.parse(o.items), ...money(o) })),
      payments: await all('SELECT * FROM payments'),
      users: await all('SELECT id,name,phone,gstin,ship,bill,bulk,created FROM users'),
      tickets: (await all('SELECT * FROM tickets ORDER BY created DESC')).map(t => ({ ...t, thread: JSON.parse(t.thread) })),
      enquiries: await all('SELECT * FROM enquiries ORDER BY created DESC'),
      offers: await all('SELECT * FROM offers'), posters: await all('SELECT * FROM posters'),
      visits: await all('SELECT * FROM visits'), ledger: await all('SELECT * FROM ledger ORDER BY id DESC')
    });
    const k = p.slice(11);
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
      const requestId = String(b.request_id || '').trim();

      if (!/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) {
        return J({ error: 'Invalid POS request ID' }, 400);
      }

      // Idempotency: a retry returns the original sale without new deductions.
      const existing = await one(
        'SELECT id,invoice_no,total,paid,due,payment_status FROM sales WHERE pos_request_id=?',
        requestId
      );

      if (existing) {
        return J({
          ok: 1,
          duplicate: true,
          sale_id: existing.id,
          invoice_no: existing.invoice_no,
          total: existing.total,
          paid: existing.paid,
          due: existing.due,
          payment_status: existing.payment_status
        });
      }

      if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 100) {
        return J({ error: 'Add between 1 and 100 sale items' }, 400);
      }

      // Merge repeated product IDs and validate quantities.
      const requested = new Map();

      for (const item of b.items) {
        const productId = Number(item.product_id);
        const quantity = Number(item.quantity);

        if (
          !Number.isSafeInteger(productId) || productId < 0 ||
          !Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 1000000
        ) {
          return J({ error: 'Invalid product or quantity' }, 400);
        }

        const combined = (requested.get(productId) || 0) + quantity;

        if (!Number.isSafeInteger(combined) || combined > 1000000) {
          return J({ error: 'Invalid combined product quantity' }, 400);
        }

        requested.set(productId, combined);
      }

      const settings = await one(
        'SELECT default_store_id,pos_gst_enabled,seller_gstin FROM billing_settings WHERE id=1'
      );

      if (!settings) {
        return J({ error: 'Billing settings are not configured' }, 409);
      }

      const storeId = String(
        b.store_id == null || b.store_id === ''
          ? settings.default_store_id
          : b.store_id
      );

      const store = await one(
        'SELECT * FROM stores WHERE id=? AND active=1',
        storeId
      );

      if (!store) {
        return J({ error: 'Selected billing branch is not active' }, 404);
      }

      const gstEnabled = Number(settings.pos_gst_enabled) === 1;
      const sellerGstin = String(settings.seller_gstin || '').trim();

      if (gstEnabled && !sellerGstin) {
        return J({ error: 'Seller GSTIN is required before GST billing can be enabled' }, 409);
      }

      // Resolve registered customer details from the database.
      let customerId = null;
      let customerName = '';
      let customerPhone = '';
      let customerAddress = '';
      let customerGstin = '';

      if (b.customer_id != null && String(b.customer_id).trim() !== '') {
        customerId = String(b.customer_id).trim();

        const customer = await one(
          'SELECT id,name,phone,gstin,bill,ship FROM users WHERE id=?',
          customerId
        );

        if (!customer) {
          return J({ error: 'Registered customer not found' }, 404);
        }

        customerName = customer.name || '';
        customerPhone = customer.phone || '';
        customerAddress = customer.bill || customer.ship || '';
        customerGstin = customer.gstin || '';
      } else {
        customerName = String(b.customer_name || '').trim();
        customerPhone = String(b.customer_phone || '').trim();
        customerAddress = String(b.customer_address || '').trim();
        customerGstin = String(b.customer_gstin || '').trim();
      }

      // Read authoritative retail prices, GST rates and stock from products.
      const lines = [];
      let subtotalPaise = 0;
      let gstPaise = 0;

      for (const [productId, quantity] of requested) {
        const product = await one(
          'SELECT id,name,retail,gst,stock,hidden FROM products WHERE id=?',
          productId
        );

        if (!product || Number(product.hidden) === 1) {
          return J({ error: 'Product not found or unavailable', product_id: productId }, 404);
        }

        const rate = Number(product.retail);
        const ratePaise = Math.round(rate * 100);
        const stock = Number(product.stock);
        const taxRate = gstEnabled ? Number(product.gst ?? 0) : 0;

        if (!Number.isFinite(rate) || ratePaise <= 0 || !Number.isSafeInteger(ratePaise)) {
          return J({ error: 'Invalid retail price for ' + product.name }, 409);
        }

        if (!Number.isSafeInteger(stock) || stock < quantity) {
          return J({
            error: 'Insufficient stock for ' + product.name,
            available: stock,
            requested: quantity
          }, 409);
        }

        if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
          return J({ error: 'Invalid GST rate for ' + product.name }, 409);
        }

        const lineTaxablePaise = ratePaise * quantity;
        const lineTaxPaise = gstEnabled
          ? Math.round(lineTaxablePaise * taxRate / 100)
          : 0;
        const lineTotalPaise = lineTaxablePaise + lineTaxPaise;

        if (
          !Number.isSafeInteger(lineTaxablePaise) ||
          !Number.isSafeInteger(lineTaxPaise) ||
          !Number.isSafeInteger(lineTotalPaise)
        ) {
          return J({ error: 'Sale amount is too large' }, 400);
        }

        subtotalPaise += lineTaxablePaise;
        gstPaise += lineTaxPaise;

        lines.push({
          productId,
          name: product.name || '',
          quantity,
          ratePaise,
          taxRate,
          taxablePaise: lineTaxablePaise,
          taxPaise: lineTaxPaise,
          totalPaise: lineTotalPaise
        });
      }

      const totalPaise = subtotalPaise + gstPaise;

      if (
        !Number.isSafeInteger(subtotalPaise) ||
        !Number.isSafeInteger(gstPaise) ||
        !Number.isSafeInteger(totalPaise) ||
        totalPaise <= 0
      ) {
        return J({ error: 'Invalid sale total' }, 400);
      }

      // Validate split payments using integer paise.
      const payments = b.payments == null ? [] : b.payments;

      if (!Array.isArray(payments) || payments.length > 3) {
        return J({ error: 'Invalid payment entries' }, 400);
      }

      const paymentRows = [];
      const paymentMethods = new Set();
      let paidPaise = 0;

      for (const payment of payments) {
        const method = String(payment.method || '').toUpperCase();
        const amount = Number(payment.amount);
        const amountPaise = Math.round(amount * 100);

        if (!['CASH', 'UPI', 'CARD'].includes(method)) {
          return J({ error: 'Payment method must be CASH, UPI or CARD' }, 400);
        }

        if (paymentMethods.has(method)) {
          return J({ error: 'Use one entry per payment method' }, 400);
        }

        if (
          !Number.isFinite(amount) ||
          !Number.isSafeInteger(amountPaise) ||
          amountPaise <= 0 ||
          Math.abs(amount * 100 - amountPaise) > 0.000001
        ) {
          return J({ error: 'Enter a valid payment amount with up to two decimal places' }, 400);
        }

        paymentMethods.add(method);
        paidPaise += amountPaise;
        paymentRows.push({ method, amountPaise });
      }

      if (!Number.isSafeInteger(paidPaise) || paidPaise > totalPaise) {
        return J({ error: 'Payment exceeds the sale total' }, 400);
      }

      if (!customerId && paidPaise !== totalPaise) {
        return J({ error: 'Walk-in customers must pay the full amount' }, 400);
      }

      const duePaise = totalPaise - paidPaise;
      const paymentStatus = duePaise === 0
        ? 'PAID'
        : paidPaise > 0 ? 'PARTIAL' : 'UNPAID';

      const created = now();
      const invoiceDate = day();
      const saleId = id('SAL') + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();
      const invoiceMode = gstEnabled ? 'GST_TAX_INVOICE' : 'POS_NON_GST';

      // Reserve invoice number for this branch.
      const allocation = await q(
        `UPDATE stores
         SET next_invoice_no=next_invoice_no+1,updated=?
         WHERE id=? AND active=1
         RETURNING next_invoice_no-1 AS allocated_no`,
        created,
        storeId
      ).first();

      if (!allocation) {
        return J({ error: 'Could not allocate invoice number' }, 409);
      }

      const invoiceNo =
        (store.invoice_prefix || 'EV') + '-' +
        String(allocation.allocated_no).padStart(5, '0');

      // The sale insert checks all stock quantities again inside the transaction.
      const stockGuard = lines
        .map(() => 'EXISTS (SELECT 1 FROM products WHERE id=? AND hidden=0 AND stock>=?)')
        .join(' AND ');

      const saleInsert = q(
        `INSERT OR IGNORE INTO sales (
          id,source,online_order_id,pos_request_id,store_id,invoice_no,
          invoice_date,invoice_mode,customer_id,customer_name,
          customer_phone,customer_address,customer_gstin,
          subtotal,discount,taxable,gst_amount,total,paid,due,
          payment_status,status,store_name_snapshot,
          store_legal_name_snapshot,store_parent_brand_snapshot,
          store_address_snapshot,store_phone_snapshot,store_email_snapshot,
          store_gstin_snapshot,created,updated
        )
        SELECT
          ?,'POS',NULL,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,0,?,
          'UNPAID','COMPLETED',?,?,?,?,?,?,?,?,?
        WHERE EXISTS (SELECT 1 FROM stores WHERE id=? AND active=1)
          AND ${stockGuard}`,
        saleId,
        requestId,
        storeId,
        invoiceNo,
        invoiceDate,
        invoiceMode,
        customerId,
        customerName,
        customerPhone,
        customerAddress,
        customerGstin,
        subtotalPaise / 100,
        subtotalPaise / 100,
        gstPaise / 100,
        totalPaise / 100,
        duePaise / 100,
        store.name,
        store.legal_name,
        store.parent_brand,
        store.address,
        store.phone,
        store.email,
        sellerGstin,
        created,
        created,
        storeId,
        ...lines.flatMap(line => [line.productId, line.quantity])
      );

      const batch = [saleInsert];

      for (const line of lines) {
        batch.push(q(
          `UPDATE products
           SET stock=stock-?
           WHERE id=? AND stock>=?
             AND EXISTS (
               SELECT 1 FROM sales WHERE id=? AND pos_request_id=?
             )`,
          line.quantity,
          line.productId,
          line.quantity,
          saleId,
          requestId
        ));

        batch.push(q(
          `INSERT INTO stock_movements (
            store_id,product_id,sale_id,movement_type,quantity,note,created
          )
          SELECT ?,?,?,'POS_SALE',?,?,?
          WHERE EXISTS (
            SELECT 1 FROM sales WHERE id=? AND pos_request_id=?
          )`,
          storeId,
          line.productId,
          saleId,
          -line.quantity,
          'POS invoice ' + invoiceNo,
          created,
          saleId,
          requestId
        ));

        batch.push(q(
          `INSERT INTO sale_items (
            sale_id,product_id,product_name,quantity,unit_rate,
            discount,tax_rate,taxable,tax_amount,line_total
          )
          SELECT ?,?,?,?,?,0,?,?,?,?
          WHERE EXISTS (
            SELECT 1 FROM sales WHERE id=? AND pos_request_id=?
          )`,
          saleId,
          line.productId,
          line.name,
          line.quantity,
          line.ratePaise / 100,
          line.taxRate,
          line.taxablePaise / 100,
          line.taxPaise / 100,
          line.totalPaise / 100,
          saleId,
          requestId
        ));
      }

      for (let i = 0; i < paymentRows.length; i++) {
        const payment = paymentRows[i];

        batch.push(q(
          `INSERT INTO sale_payments (
            sale_id,amount,method,reference,created
          )
          SELECT ?,?,?,?,?
          WHERE EXISTS (
            SELECT 1 FROM sales WHERE id=? AND pos_request_id=?
          )`,
          saleId,
          payment.amountPaise / 100,
          payment.method,
          'POS-' + requestId + '-' + (i + 1),
          created,
          saleId,
          requestId
        ));
      }

      batch.push(q(
        `UPDATE sales
         SET paid=?,due=?,payment_status=?,updated=?
         WHERE id=? AND pos_request_id=?`,
        paidPaise / 100,
        duePaise / 100,
        paymentStatus,
        now(),
        saleId,
        requestId
      ));

      await D.batch(batch);

      // Re-read by request ID: handles concurrent retries safely.
      const saved = await one(
        `SELECT id,invoice_no,total,paid,due,payment_status
         FROM sales WHERE pos_request_id=?`,
        requestId
      );

      if (!saved) {
        return J({
          error: 'Sale was not created. Stock or branch availability may have changed; check inventory and retry with a new request ID.'
        }, 409);
      }

      return J({
        ok: 1,
        duplicate: saved.id !== saleId,
        sale_id: saved.id,
        invoice_no: saved.invoice_no,
        total: saved.total,
        paid: saved.paid,
        due: saved.due,
        payment_status: saved.payment_status
      });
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
    } else if (k === 'product') {
      const v = [b.name, b.cat, b.emoji || '🎁', +b.retail, +b.mrp || +b.retail, +b.bulk || 0, +b.purchase || 0, b.gst == null ? 18 : +b.gst, +b.moq || 1, +b.stock || 0, b.hidden ? 1 : 0];
      if (b.id !== undefined && b.id !== null && b.id !== '') await run('UPDATE products SET name=?,cat=?,emoji=?,retail=?,mrp=?,bulk=?,purchase=?,gst=?,moq=?,stock=?,hidden=? WHERE id=?', ...v, b.id);
      else await run('INSERT INTO products(name,cat,emoji,retail,mrp,bulk,purchase,gst,moq,stock,hidden) VALUES(?,?,?,?,?,?,?,?,?,?,?)', ...v);
    } else if (k === 'status') {
      const next = String(b.status || '').trim();
      if (!next || next === '__CANCELLING__' || next === '__RESTOCKING__') return J({ error: 'Invalid order status' }, 400);
      const o = await one('SELECT * FROM orders WHERE id=?', b.id);
      if (!o) return J({ error: 'Order not found' }, 404);
      const items = JSON.parse(o.items);
      if (next === 'Cancelled' && o.status !== 'Cancelled') {
        const batch = [q("UPDATE orders SET status='__CANCELLING__' WHERE id=? AND status<>'Cancelled'", b.id)];
        for (const x of items) batch.push(q("UPDATE products SET stock=stock+? WHERE id=? AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status='__CANCELLING__')", x.qty, x.id, b.id));
        batch.push(q("UPDATE orders SET status='Cancelled' WHERE id=? AND status='__CANCELLING__'", b.id));
        await D.batch(batch);
      } else if (o.status === 'Cancelled' && next !== 'Cancelled') {
        const guard = items.map(() => 'EXISTS (SELECT 1 FROM products WHERE id=? AND stock>=?)').join(' AND ');
        const args = items.flatMap(x => [x.id, x.qty]);
        const batch = [q(`UPDATE orders SET status='__RESTOCKING__' WHERE id=? AND status='Cancelled' AND ${guard}`, b.id, ...args)];
        for (const x of items) batch.push(q("UPDATE products SET stock=stock-? WHERE id=? AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status='__RESTOCKING__')", x.qty, x.id, b.id));
        batch.push(q("UPDATE orders SET status=? WHERE id=? AND status='__RESTOCKING__'", next, b.id));
        const result = await D.batch(batch);
        if (!(result[0]?.meta?.changes > 0)) return J({ error: 'Insufficient stock to reactivate this order' }, 409);
      } else {
        await run('UPDATE orders SET status=? WHERE id=?', next, b.id);
      }
      try { await syncOnlineOrder(b.id); } catch (e) { console.error('Online status sync failed:', e); }
    } else if (k === 'payment') {
      const amount = Number(b.amount);
      if (!Number.isFinite(amount) || amount <= 0) return J({ error: 'Enter a valid payment amount' }, 400);
      const o = await one('SELECT * FROM orders WHERE id=?', b.id);
      if (!o) return J({ error: 'Order not found' }, 404);
      const totalPaise = Math.round(money(o).total * 100), roundedPaise = Math.round(amount * 100), rounded = roundedPaise / 100;
      if (rounded <= 0) return J({ error: 'Payment must be at least 0.01' }, 400);
      const saved = await run('INSERT INTO payments(order_id,amount,created) SELECT ?,?,? WHERE ? <= ? - COALESCE((SELECT CAST(ROUND(SUM(amount)*100) AS INTEGER) FROM payments WHERE order_id=?),0)', b.id, rounded, now(), roundedPaise, totalPaise, b.id);
      if (!(saved.meta?.changes > 0)) return J({ error: 'Payment exceeds the outstanding order balance' }, 400);
      try { await syncOnlineOrder(b.id); } catch (e) { console.error('Online payment sync failed:', e); }
    }
    else if (k === 'ticket') {
      const r = await one('SELECT thread,status FROM tickets WHERE id=?', b.id);
      if (r) {
        const th = JSON.parse(r.thread); let st = b.status || r.status;
        if (b.reply) { th.push({ f: 's', t: b.reply, at: now() }); if (st === 'Open') st = 'In progress'; }
        await run('UPDATE tickets SET thread=?,status=? WHERE id=?', JSON.stringify(th), st, b.id);
      }
    } else if (k === 'enquiry') {
      const e = await one('SELECT user_id FROM enquiries WHERE id=?', b.id);
      if (e) {
        await run('UPDATE enquiries SET status=? WHERE id=?', b.decision, b.id);
        if (b.decision === 'Approved') await run('UPDATE users SET bulk=1 WHERE id=?', e.user_id);
      }
    } else if (k === 'bulk') await run('UPDATE users SET bulk=? WHERE id=?', b.bulk ? 1 : 0, b.id);
    else if (k === 'offer') {
      if (b.op === 'add') await run('INSERT INTO offers VALUES(?,?,?,?,1)', id('OFR'), b.title, (b.code || '').toUpperCase(), +b.pct);
      else if (b.op === 'toggle') await run('UPDATE offers SET active=1-active WHERE id=?', b.id);
      else await run('DELETE FROM offers WHERE id=?', b.id);
    } else if (k === 'poster') {
      if (b.op === 'add') await run('INSERT INTO posters VALUES(?,?,?)', id('PST'), b.title || 'Poster', b.src);
      else await run('DELETE FROM posters WHERE id=?', b.id);
    } else if (k === 'ledger') await run('INSERT INTO ledger(kind,note,amount,created) VALUES(?,?,?,?)', b.kind, b.note, +b.amount, now());
    else if (k === 'receive') {
      const qty = Number(b.qty), cost = Number(b.cost || 0);
      if (!Number.isSafeInteger(qty) || qty <= 0 || !Number.isFinite(cost) || cost < 0) return J({ error: 'Enter a valid received quantity and unit cost' }, 400);
      const r = await one('SELECT name FROM products WHERE id=?', b.id);
      if (!r) return J({ error: 'Product not found' }, 404);
      const batch = [q('UPDATE products SET stock=stock+? WHERE id=?', qty, b.id)];
      if (cost > 0) batch.push(q("INSERT INTO ledger(kind,note,amount,created) VALUES('Purchase',?,?,?)", `${r.name} x ${qty}`, +(qty * cost).toFixed(2), now()));
      await D.batch(batch);
    } else return J({ error: 'Unknown action' }, 404);
    return J({ ok: 1 });
  }
  return J({ error: 'Not found' }, 404);
}
