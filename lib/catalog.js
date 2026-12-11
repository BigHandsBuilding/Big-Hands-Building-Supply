// Loads the product catalogue and applies data/overrides.json (descriptions, hidden options, quantity price tiers).
const catalog = require('../data/catalog.json');
const overrides = require('../data/overrides.json');

// Tidy option text (double spaces, "--", typos from data/overrides.json optionValues) and option names (Color -> Colour).
const tidy = (v) => { const t = String(v).replace(/\s*--\s*/g, ' – ').replace(/\s+/g, ' ').trim(); return (overrides.optionValues || {})[t] || t; };
for (const p of catalog.products) {
  p.options = p.options.map((n) => (overrides.optionNames || {})[n] || n);
  const renamed = p.variants.map((v) => v.options.map(tidy));
  if (new Set(renamed.map((x) => x.join('\u0000'))).size === p.variants.length) {
    p.variants.forEach((v, i) => { if (v.title === v.options.join(' / ')) v.title = renamed[i].join(' / '); v.options = renamed[i]; });
  }
}

for (const p of catalog.products) {
  const o = overrides.products[p.handle];
  if (!o) continue;
  if (o.title) p.title = o.title;
  if (o.categories) p.categories = o.categories;
  if (o.description) p.description = o.description;
  if (o.appendDescription) p.description = (p.description || '') + o.appendDescription;
  if (o.hideVariants) p.variants = p.variants.filter((v) => !o.hideVariants.includes(v.id));
  if (o.tiers) for (const v of p.variants) if (o.tiers[v.id]) v.tiers = o.tiers[v.id].slice().sort((a, b) => a.minQty - b.minQty);
  p.summary = String(p.description || '').replace(/<[^>]+>/g, ' ')
    .replace(/&(amp|nbsp|lt|gt|quot|#39);/g, (m, e) => ({ amp: '&', nbsp: ' ', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]).replace(/\s+/g, ' ').trim().slice(0, 160);
}
// A product with no options has one variant: give it the product's own name (Shopify left old promo text in some).
for (const p of catalog.products) if (!p.options.length) for (const v of p.variants) v.title = p.title;

// Unit price for a quantity, using quantity tiers where a variant has them.
// "You may also need": accessories and parts that go with a product (data/overrides.json alsoNeed).
const byHandle = new Map(catalog.products.map((p) => [p.handle, p]));
for (const [h, list] of Object.entries(overrides.alsoNeed || {})) {
  const p = byHandle.get(h);
  if (p) p.alsoNeed = list.filter((x) => x !== h && byHandle.has(x));
}

// A promotion takes a % off the regular price. Promotions and bulk tiers don't stack: the lower price wins.
// The % off a promotion gives: one flat %, or steps by order size ("20+ → 10%, 30+ → 15%"), where the quantity is
// everything in the order that the promotion covers (promoQty).
function promoPercent(promo, qty) {
  if (!promo) return 0;
  // A "buy more" deal never takes away a flat sale running on the same product (`floor`).
  if (promo.tiers && promo.tiers.length) return promo.tiers.reduce((pc, t) => (qty >= t.min ? Math.max(pc, t.percent) : pc), promo.floor || 0);
  return promo.percent || 0;
}
function unitPrice(variant, qty, promo = variant.promo, promoQty = qty) {
  let price = variant.price;
  for (const t of variant.tiers || []) if (qty >= t.minQty) price = t.price;
  const pc = promoPercent(promo, promoQty);
  if (pc > 0) price = Math.min(price, Math.round(variant.price * (100 - pc)) / 100);
  return price;
}

module.exports = { catalog, unitPrice, promoPercent };
