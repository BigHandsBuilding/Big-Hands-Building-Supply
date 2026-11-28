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
          name: product.title,
          ...(variant.options.length && variant.title !== product.title ? { description: variant.title } : {}),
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

app.get('/api/order/:sessionId', async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Stripe not configured' });
  try {
    const s = await stripe.checkout.sessions.retrieve(req.params.sessionId);
    res.json({ email: s.customer_details?.email, total: s.amount_total / 100, status: s.payment_status });
  } catch {
    res.status(404).json({ error: 'Order not found' });
  }
});

// Local: `node server.js`. On Vercel the exported app is used as a serverless function.
if (require.main === module) {
  app.listen(PORT, () => console.log(`Big Hands site on http://localhost:${PORT} — ${catalog.products.length} products — Stripe ${stripe ? 'enabled' : 'NOT configured'}`));
}
module.exports = app;
