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

app.post('/api/checkout', async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Online payment is not configured yet.' });
  const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 100) : [];
  const BASE_URL = baseUrl(req);
  const line_items = [];
  for (const item of items) {
    const found = variants.get(String(item.variantId));
    const quantity = Math.floor(Number(item.qty));
    if (!found) return res.status(400).json({ error: 'An item in your cart is no longer available. Please remove it and try again.' });
    const { product, variant } = found;
    if (!variant.available) return res.status(400).json({ error: `${product.title} (${variant.title}) is sold out.` });
    if (!(variant.price > 0)) return res.status(400).json({ error: `${product.title} is priced on request — please contact us for a quote.` });
    if (!(quantity >= 1 && quantity <= 9999)) return res.status(400).json({ error: `Invalid quantity for ${product.title}.` });
    const image = product.images[0] && BASE_URL.startsWith('https://') ? [BASE_URL + (variant.image || product.images[0])] : undefined;
    line_items.push({
      quantity,
      // Price always comes from the server catalogue, never from the browser.
      price_data: {
        currency: 'aud',
        unit_amount: Math.round(variant.price * 100),
        tax_behavior: 'inclusive',
        product_data: {
          name: product.title,
          ...(variant.options.length ? { description: variant.title } : {}),
          ...(image ? { images: image } : {}),
          metadata: { handle: product.handle, variant_id: variant.id, sku: variant.sku },
        },
      },
    });
  }
  if (!line_items.length) return res.status(400).json({ error: 'Your cart is empty.' });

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
