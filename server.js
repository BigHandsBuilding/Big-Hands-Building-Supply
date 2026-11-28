const express = require('express');
const path = require('path');
const catalog = require('./data/catalog.json');

const PORT = process.env.PORT || 3000;
// Public URL of the site. On Vercel it's worked out from the request unless BASE_URL is set.
function baseUrl(req) {
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/$/, '');
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0];
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}
// Stripe secret key from the hosting environment (Vercel: Settings → Environment Variables).
const STRIPE_KEY = process.env.STRIPE_SECRET_KEY || process.env.Stripe_Secret_Key;
const stripe = STRIPE_KEY ? require('stripe')(STRIPE_KEY) : null;

// Delivery options offered at Stripe Checkout (amounts in cents, AUD, GST inclusive).
// TODO: confirm real delivery pricing with Big Hands.
const SHIPPING_OPTIONS = [
  { label: 'Pick up – 60-68 Hampstead Road, Auburn NSW', amount: 0 },
  { label: 'Delivery – South West Sydney', amount: 7500 },
];

// variantId -> { product, variant }
const variants = new Map();
for (const product of catalog.products) for (const v of product.variants) variants.set(v.id, { product, variant: v });

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.get('/api/catalog', (req, res) => res.json({ categories: catalog.categories, products: catalog.products }));
app.get('/api/config', (req, res) => res.json({ stripeEnabled: !!stripe }));

// Check a cart sent from the browser against the catalogue. Prices always come from the server.
function readCart(body) {
  const items = Array.isArray(body && body.items) ? body.items.slice(0, 100) : [];
  const lines = [];
  for (const item of items) {
    const found = variants.get(String(item.variantId));
    const quantity = Math.floor(Number(item.qty));
    if (!found) return { error: 'An item in your cart is no longer available. Please remove it and try again.' };
    const { product, variant } = found;
    if (!variant.available) return { error: `${product.title} (${variant.title}) is sold out.` };
    if (!(variant.price > 0)) return { error: `${product.title} is priced on request — please contact us for a quote.` };
    if (!(quantity >= 1 && quantity <= 9999)) return { error: `Invalid quantity for ${product.title}.` };
    lines.push({ product, variant, quantity });
  }
  if (!lines.length) return { error: 'Your cart is empty.' };
  return { lines };
}

app.post('/api/checkout', async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Online payment is not configured yet.' });
  const cart = readCart(req.body);
  if (cart.error) return res.status(400).json({ error: cart.error });
  const BASE_URL = baseUrl(req);
  const line_items = cart.lines.map(({ product, variant, quantity }) => {
    const image = product.images[0] && BASE_URL.startsWith('https://') ? [BASE_URL + (variant.image || product.images[0])] : undefined;
    return {
      quantity,
      price_data: {
        currency: 'aud',
        unit_amount: Math.round(variant.price * 100),
        tax_behavior: 'inclusive',
        product_data: {
          // Size/colour goes in the name so it shows on receipts, the order desk and packing lists.
          name: variant.options.length && variant.title !== product.title ? `${product.title} – ${variant.title}` : product.title,
          ...(image ? { images: image } : {}),
          metadata: { handle: product.handle, variant_id: variant.id, sku: variant.sku },
        },
      },
    };
  });

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items,
      phone_number_collection: { enabled: true },
      shipping_address_collection: { allowed_countries: ['AU'] },
      shipping_options: SHIPPING_OPTIONS.map((o) => ({
        shipping_rate_data: {
          type: 'fixed_amount',
          display_name: o.label,
          fixed_amount: { amount: o.amount, currency: 'aud' },
          tax_behavior: 'inclusive',
        },
      })),
      custom_text: { submit: { message: 'We will contact you to confirm your pick-up or delivery time.' } },
      success_url: `${BASE_URL}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${BASE_URL}/cart`,
    });
    res.json({ url: session.url });
  } catch (err) {
    console.error('Stripe checkout error:', err.message);
    res.status(500).json({ error: 'Could not start checkout. Please try again or call 1300 242 799.' });
  }
});

// "Pay in person" orders: recorded in Stripe as an unpaid invoice for staff to mark paid at the counter.
// Needs the Stripe key to have Customers: Write and Invoices: Write permissions.
const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);
app.post('/api/order-in-person', async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Ordering is not available right now. Please call 1300 242 799.' });
  const b = req.body || {};
  if (b.website) return res.status(400).json({ error: 'Could not place order.' }); // spam trap field
  const cart = readCart(b);
  if (cart.error) return res.status(400).json({ error: cart.error });
  const name = clean(b.name, 100), email = clean(b.email, 200), phone = clean(b.phone, 40);
  const fulfilment = b.fulfilment === 'delivery' ? 'delivery' : 'pickup';
  const address = clean(b.address, 300), notes = clean(b.notes, 450);
  if (!name || !phone || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Please enter your name, phone number and a valid email.' });
  if (fulfilment === 'delivery' && !address) return res.status(400).json({ error: 'Please enter a delivery address.' });

  const howLabel = fulfilment === 'delivery' ? `Delivery to: ${address} (delivery cost to be confirmed by phone)` : 'Pick up – 60-68 Hampstead Road, Auburn NSW';
  try {
    const customer = await stripe.customers.create({ name, email, phone, metadata: { source: 'website' } });
    const invoice = await stripe.invoices.create({
      customer: customer.id,
      currency: 'aud',
      collection_method: 'send_invoice',
      days_until_due: 7,
      auto_advance: false, // don't email or chase the customer automatically
      pending_invoice_items_behavior: 'exclude',
      description: `Website order – PAY IN PERSON. ${howLabel}`,
      custom_fields: [{ name: 'Payment', value: 'Pay in person' }, { name: 'Fulfilment', value: fulfilment === 'delivery' ? 'Delivery' : 'Pick up' }],
      footer: notes ? `Customer notes: ${notes}` : undefined,
      metadata: { source: 'website', payment: 'in_person', fulfilment, phone, address: address.slice(0, 450), notes },
    });
    for (const { product, variant, quantity } of cart.lines) {
      await stripe.invoiceItems.create({
        customer: customer.id,
        invoice: invoice.id,
        currency: 'aud',
        description: variant.options.length && variant.title !== product.title ? `${product.title} – ${variant.title}` : product.title,
        unit_amount_decimal: String(Math.round(variant.price * 100)),
        quantity,
        metadata: { handle: product.handle, variant_id: variant.id, sku: variant.sku },
      });
    }
    const final = await stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: false });
    res.json({ reference: final.number, total: final.total / 100, fulfilment });
  } catch (err) {
    console.error('In-person order error:', err.type, err.code, err.message);
    res.status(500).json({ error: 'Sorry, we could not place your order. Please call 1300 242 799.' });
  }
});

// Customer accounts (Supabase). Public values: what users can do is enforced by the database rules.
const SUPABASE_URL = 'https://aynhkquiqziiyzpadqme.supabase.co';
const SUPABASE_KEY = 'sb_publishable__WDdYGSR175rQKCWMEkbsQ_20hH5azp';

// Returns the logged-in user (with a confirmed email) for the request's access token, or null.
async function currentUser(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    const user = await r.json();
    return user && user.email && user.email_confirmed_at ? user : null;
  } catch { return null; }
}

// "My orders": paid online orders and pay-in-person orders made with the account's email.
app.get('/api/my-orders', async (req, res) => {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: 'Please log in again.' });
  if (!stripe) return res.json({ orders: [] });
  const email = user.email.toLowerCase();
  try {
    const orders = [];
    const sessions = await stripe.checkout.sessions.list({ customer_details: { email }, status: 'complete', limit: 20 });
    await Promise.all(sessions.data.map(async (s) => {
      const items = await stripe.checkout.sessions.listLineItems(s.id, { limit: 50 });
      const o = sessionToOrder(s, items.data);
      orders.push({ ...o, date: o.created, payment: 'Paid online', status: o.paid ? 'Paid' : s.payment_status, statusClass: o.paid ? 'paid' : 'due' });
    }));
    const customers = await stripe.customers.list({ email, limit: 10 });
    for (const c of customers.data) {
      const invoices = await stripe.invoices.list({ customer: c.id, limit: 20 });
      for (const inv of invoices.data) {
        if (!isWebsiteInvoice(inv)) continue;
        const o = invoiceToOrder(inv);
        const how = o.fulfilment === 'delivery' ? 'Delivery' : 'Pick up';
        const status = o.cancelled ? 'Cancelled' : o.paid ? 'Paid' : (inv.metadata.payment === 'link' ? 'Awaiting payment' : 'Pay in person');
        orders.push({ ...o, date: o.created, payment: `${o.paid ? 'Paid' : o.payUrl ? 'Pay online' : 'Pay in person'} · ${how}`,
                      status, statusClass: o.paid ? 'paid' : o.cancelled ? 'void' : 'unpaid' });
      }
    }
    // Progress set by the office on the order desk (packed, ready for pick-up, delivery date…).
    try {
      const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/order_progress`, { method: 'POST',
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_ids: orders.map((o) => o.id) }) });
      const rows = r.ok ? await r.json() : [];
      const byId = Object.fromEntries(rows.map((x) => [x.order_id, x]));
      for (const o of orders) o.progress = progressLabel(o, byId[o.id]);
    } catch { for (const o of orders) o.progress = progressLabel(o, null); }
    // Only send what the customer needs to see.
    res.json({ orders: orders.sort((a, b) => b.date - a.date).map((o) => ({
      reference: o.reference, date: o.date, total: o.total, payment: o.payment, status: o.status, statusClass: o.statusClass,
      progress: o.progress, payUrl: o.payUrl || null, items: o.items || [] })) });
  } catch (err) {
    console.error('my-orders error:', err.type, err.code, err.message);
    res.status(500).json({ error: 'Could not load your orders right now. Please try again later.' });
  }
});

// What a customer sees about where their order is up to.
function progressLabel(o, st) {
  const fmt = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
  if (o.cancelled || (st && st.status === 'cancelled')) return { step: 'cancelled', text: 'Cancelled' };
  const s = st ? st.status : 'new', date = st && st.delivery_date;
  if (o.fulfilment === 'delivery') {
    if (s === 'delivered') return { step: 'done', text: 'Delivered' };
    if (s === 'packed') return { step: 'ready', text: date ? `Packed – delivery on ${fmt(date)}` : 'Packed – we’ll call to book your delivery' };
    return { step: 'received', text: date ? `Order received – delivery booked for ${fmt(date)}` : 'Order received – we’ll call to book your delivery' };
  }
  if (s === 'collected') return { step: 'done', text: 'Collected' };
  if (s === 'packed') return { step: 'ready', text: 'Ready for pick-up at our Auburn store' };
  return { step: 'received', text: 'Order received – we’ll let you know when it’s ready' };
}

// True if the logged-in user is Big Hands office staff (checked with the user's own token).
async function isOffice(req, user) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` } });
    const rows = await r.json();
    return Array.isArray(rows) && rows[0] && rows[0].role === 'admin';
  } catch { return false; }
}

// Order desk: recent website orders from Stripe (paid online + pay in person), for office staff only.
// ---- Order helpers: turn Stripe checkout sessions (paid online) and invoices (pay in person, phone, counter)
// into one order shape used by the order desk, the customer database and customer accounts.
function sessionToOrder(s, items) {
  const ship = (s.collected_information && s.collected_information.shipping_details) || s.shipping_details || null;
  const a = ship && ship.address;
  const delivery = s.shipping_cost ? s.shipping_cost.amount_total > 0 : false;
  return {
    id: s.id, reference: s.id.slice(-8).toUpperCase(), created: s.created, total: s.amount_total / 100,
    payment: s.payment_status === 'paid' ? 'Paid online' : 'Online – ' + s.payment_status, paid: s.payment_status === 'paid', origin: 'Website',
    fulfilment: delivery ? 'delivery' : 'pickup',
    customer: { name: (s.customer_details && s.customer_details.name) || (ship && ship.name) || '', email: s.customer_details && s.customer_details.email, phone: s.customer_details && s.customer_details.phone },
    address: delivery && a ? [a.line1, a.line2, a.city, a.state, a.postal_code].filter(Boolean).join(', ') : '',
    notes: '',
    items: items ? items.map((i) => ({ description: i.description, detail: '', quantity: i.quantity })) : null,
    cancelled: false,
  };
}
const isWebsiteInvoice = (inv) => inv.metadata && inv.metadata.source === 'website' && inv.status !== 'draft';
function invoiceToOrder(inv) {
  const office = inv.metadata.channel === 'office';
  const method = { card: 'card', cash: 'cash', transfer: 'bank transfer' }[inv.metadata.paid_method];
  const payment = inv.status === 'paid'
    ? (office && method ? `Paid (${method})` : 'Paid')
    : (inv.metadata.payment === 'link' ? 'Payment link sent (unpaid)' : 'Pay in person (unpaid)');
  return {
    id: inv.id, reference: inv.number || inv.id.slice(-8), created: inv.created, total: inv.total / 100,
    payment, paid: inv.status === 'paid', origin: office ? (inv.metadata.order_type === 'counter' ? 'Counter order' : 'Phone order') : 'Website',
    payUrl: inv.status === 'open' && inv.metadata.payment === 'link' ? inv.hosted_invoice_url : null,
    fulfilment: inv.metadata.fulfilment === 'delivery' ? 'delivery' : 'pickup',
    customer: { name: inv.customer_name || inv.metadata.customer_name || '', email: inv.customer_email, phone: inv.customer_phone || inv.metadata.phone },
    address: inv.metadata.address || '', notes: inv.metadata.notes || '',
    items: inv.lines && inv.lines.data ? inv.lines.data.map((l) => ({ description: l.description, detail: '', quantity: l.quantity })) : null,
    cancelled: inv.status === 'void' || inv.status === 'uncollectible',
  };
}
// Reads up to `max` objects from a Stripe list, following pages.
async function listAll(listFn, params, max) {
  const out = [];
  for await (const obj of listFn(params)) { out.push(obj); if (out.length >= max) break; }
  return out;
}
async function officeGuard(req, res) {
  const user = await currentUser(req);
  if (!user) { res.status(401).json({ error: 'Please log in again.' }); return null; }
  if (!(await isOffice(req, user))) { res.status(403).json({ error: 'Office staff only.' }); return null; }
  return user;
}

// Order desk: recent website orders from Stripe (paid online + pay in person + phone/counter), for office staff only.
app.get('/api/office/orders', async (req, res) => {
  if (!(await officeGuard(req, res))) return;
  if (!stripe) return res.json({ orders: [] });
  try {
    const sessions = await stripe.checkout.sessions.list({ status: 'complete', limit: 50 });
    const orders = await Promise.all(sessions.data.map(async (s) =>
      sessionToOrder(s, (await stripe.checkout.sessions.listLineItems(s.id, { limit: 100 })).data)));
    const invoices = await stripe.invoices.list({ limit: 50 });
    for (const inv of invoices.data) if (isWebsiteInvoice(inv)) orders.push(invoiceToOrder(inv));
    orders.sort((a, b) => b.created - a.created);
    res.json({ orders });
  } catch (err) {
    console.error('office orders error:', err.type, err.code, err.message);
    res.status(500).json({ error: 'Could not load orders from Stripe: ' + (err.message || 'unknown error') });
  }
});

// One order with its items (customer database detail view).
app.get('/api/office/order/:id', async (req, res) => {
  if (!(await officeGuard(req, res))) return;
  if (!stripe) return res.status(503).json({ error: 'Stripe is not configured.' });
  const id = String(req.params.id);
  try {
    if (id.startsWith('cs_')) {
      const s = await stripe.checkout.sessions.retrieve(id);
      return res.json({ order: sessionToOrder(s, (await stripe.checkout.sessions.listLineItems(id, { limit: 100 })).data) });
    }
    if (id.startsWith('in_')) {
      const inv = await stripe.invoices.retrieve(id);
      if (!isWebsiteInvoice(inv)) return res.status(404).json({ error: 'Order not found.' });
      return res.json({ order: invoiceToOrder(inv) });
    }
    res.status(404).json({ error: 'Order not found.' });
  } catch (err) {
    res.status(404).json({ error: 'Order not found.' });
  }
});

// Customer database: everyone who has ordered (website, phone, counter), grouped by email (or phone if no email).
app.get('/api/office/customers', async (req, res) => {
  if (!(await officeGuard(req, res))) return;
  if (!stripe) return res.json({ customers: [] });
  try {
    const [sessions, invoices] = await Promise.all([
      listAll((p) => stripe.checkout.sessions.list(p), { status: 'complete', limit: 100 }, 1000),
      listAll((p) => stripe.invoices.list(p), { limit: 100 }, 1000),
    ]);
    const orders = sessions.map((s) => sessionToOrder(s, null)).concat(invoices.filter(isWebsiteInvoice).map(invoiceToOrder));
    const byKey = new Map();
    for (const o of orders) {
      const email = (o.customer.email || '').toLowerCase().trim();
      const digits = String(o.customer.phone || '').replace(/\D/g, '');
      const key = email || (digits ? 'phone:' + digits : 'name:' + (o.customer.name || 'unknown').toLowerCase());
      if (!byKey.has(key)) byKey.set(key, { key, name: '', email: email || '', phone: '', orders: [] });
      const c = byKey.get(key);
      if (!c.name && o.customer.name) c.name = o.customer.name;
      if (!c.phone && o.customer.phone) c.phone = o.customer.phone;
      c.orders.push({ id: o.id, reference: o.reference, created: o.created, total: o.total, paid: o.paid, payment: o.payment,
                      origin: o.origin, fulfilment: o.fulfilment, cancelled: o.cancelled });
    }
    const customers = [...byKey.values()].map((c) => {
      c.orders.sort((a, b) => b.created - a.created);
      const live = c.orders.filter((o) => !o.cancelled);
      return { ...c, orderCount: live.length, totalSpent: live.reduce((s, o) => s + o.total, 0),
               unpaid: live.filter((o) => !o.paid).reduce((s, o) => s + o.total, 0), lastOrder: c.orders[0] ? c.orders[0].created : 0 };
    }).sort((a, b) => b.lastOrder - a.lastOrder);
    res.json({ customers, scanned: { online: sessions.length, invoices: invoices.length } });
  } catch (err) {
    console.error('customers error:', err.type, err.code, err.message);
    res.status(500).json({ error: 'Could not load customers from Stripe: ' + (err.message || 'unknown error') });
  }
});

// Phone / counter orders entered by office staff. Recorded in Stripe as an invoice so they appear on the order desk.
// payment: 'paid' (paid at the counter), 'later' (pay on pick-up/delivery), 'link' (Stripe emails the customer a payment link)
app.post('/api/office/orders', async (req, res) => {
  const user = await officeGuard(req, res);
  if (!user) return;
  if (!stripe) return res.status(503).json({ error: 'Stripe is not configured.' });
  const b = req.body || {};
  const name = clean(b.name, 100), phone = clean(b.phone, 40), email = clean(b.email, 200).toLowerCase();
  const fulfilment = b.fulfilment === 'delivery' ? 'delivery' : 'pickup';
  const address = clean(b.address, 300), notes = clean(b.notes, 450);
  const payment = ['paid', 'later', 'link'].includes(b.payment) ? b.payment : 'later';
  const paidMethod = ['card', 'cash', 'transfer'].includes(b.paidMethod) ? b.paidMethod : '';
  const channel = b.channel === 'counter' ? 'counter' : 'phone';
  if (!name || !phone) return res.status(400).json({ error: 'Customer name and phone are required.' });
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'That email address doesn’t look right.' });
  if (payment === 'link' && !email) return res.status(400).json({ error: 'An email address is needed to send a payment link.' });
  if (payment === 'paid' && !paidMethod) return res.status(400).json({ error: 'Choose how the customer paid.' });
  if (fulfilment === 'delivery' && !address) return res.status(400).json({ error: 'Please enter the delivery address.' });

  // Lines: catalogue items (price from the catalogue unless staff override it) or custom items (e.g. delivery fee, special cuts).
  const raw = Array.isArray(b.items) ? b.items.slice(0, 100) : [];
  const lines = [];
  for (const it of raw) {
    const quantity = Math.floor(Number(it.qty));
    if (!(quantity >= 1 && quantity <= 9999)) return res.status(400).json({ error: 'Each line needs a quantity between 1 and 9999.' });
    let description, unit, meta = {};
    if (it.variantId) {
      const found = variants.get(String(it.variantId));
      if (!found) return res.status(400).json({ error: 'A product on this order is no longer in the catalogue.' });
      const { product, variant } = found;
      description = variant.options.length && variant.title !== product.title ? `${product.title} – ${variant.title}` : product.title;
      unit = it.price != null && it.price !== '' ? Number(it.price) : variant.price;
      meta = { handle: product.handle, variant_id: variant.id, sku: variant.sku };
    } else {
      description = clean(it.description, 200);
      unit = Number(it.price);
      if (!description) return res.status(400).json({ error: 'Custom lines need a description.' });
    }
    if (!(unit >= 0 && unit < 1000000)) return res.status(400).json({ error: `Check the price for “${description}”.` });
    lines.push({ description, unit, quantity, meta });
  }
  if (!lines.length) return res.status(400).json({ error: 'Add at least one item.' });
  if (!lines.some((l) => l.unit > 0)) return res.status(400).json({ error: 'The order total can’t be $0.' });

  const howLabel = fulfilment === 'delivery' ? `Delivery to: ${address}` : 'Pick up – 60-68 Hampstead Road, Auburn NSW';
  try {
    let customer = null;
    if (email) customer = (await stripe.customers.list({ email, limit: 1 })).data[0] || null;
    if (!customer) customer = await stripe.customers.create({ name, phone, ...(email ? { email } : {}), metadata: { source: 'office' } });
    const invoice = await stripe.invoices.create({
      customer: customer.id, currency: 'aud', collection_method: 'send_invoice', days_until_due: 7, auto_advance: false,
      pending_invoice_items_behavior: 'exclude',
      description: `${channel === 'counter' ? 'Counter' : 'Phone'} order. ${howLabel}`,
      custom_fields: [{ name: 'Order type', value: channel === 'counter' ? 'Counter order' : 'Phone order' }, { name: 'Fulfilment', value: fulfilment === 'delivery' ? 'Delivery' : 'Pick up' }],
      footer: notes ? `Notes: ${notes}` : undefined,
      metadata: { source: 'website', channel: 'office', order_type: channel, payment, paid_method: paidMethod, fulfilment, phone, customer_name: name,
                  address: address.slice(0, 450), notes, entered_by: (user.email || '').slice(0, 100) },
    });
    for (const l of lines) {
      await stripe.invoiceItems.create({ customer: customer.id, invoice: invoice.id, currency: 'aud', description: l.description,
        unit_amount_decimal: String(Math.round(l.unit * 100)), quantity: l.quantity, metadata: l.meta });
    }
    let final = await stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: false });
    if (payment === 'paid') final = await stripe.invoices.pay(final.id, { paid_out_of_band: true });
    if (payment === 'link') final = await stripe.invoices.sendInvoice(final.id);
    res.json({ id: final.id, reference: final.number, total: final.total / 100, payUrl: final.hosted_invoice_url || null });
  } catch (err) {
    console.error('office order error:', err.type, err.code, err.message);
    res.status(500).json({ error: 'Could not create the order in Stripe: ' + (err.message || 'unknown error') });
  }
});

app.get('/api/order/:sessionId', async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Stripe not configured' });
  try {
    const s = await stripe.checkout.sessions.retrieve(req.params.sessionId);
    res.json({ reference: s.id.slice(-8).toUpperCase(), email: s.customer_details?.email, total: s.amount_total / 100, status: s.payment_status });
  } catch {
    res.status(404).json({ error: 'Order not found' });
  }
});

// Local: `node server.js`. On Vercel the exported app is used as a serverless function.
if (require.main === module) {
  app.listen(PORT, () => console.log(`Big Hands site on http://localhost:${PORT} — ${catalog.products.length} products — Stripe ${stripe ? 'enabled' : 'NOT configured'}`));
}
module.exports = app;
