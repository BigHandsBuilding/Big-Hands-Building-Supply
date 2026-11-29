// Loads the product catalogue and applies data/overrides.json (descriptions, hidden options, quantity price tiers).
const catalog = require('../data/catalog.json');
const overrides = require('../data/overrides.json');

for (const p of catalog.products) {
  const o = overrides.products[p.handle];
  if (!o) continue;
  if (o.categories) p.categories = o.categories;
  if (o.description) p.description = o.description;
  if (o.appendDescription) p.description = (p.description || '') + o.appendDescription;
  if (o.hideVariants) p.variants = p.variants.filter((v) => !o.hideVariants.includes(v.id));
  if (o.tiers) for (const v of p.variants) if (o.tiers[v.id]) v.tiers = o.tiers[v.id].slice().sort((a, b) => a.minQty - b.minQty);
  p.summary = String(p.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
}

// Unit price for a quantity, using quantity tiers where a variant has them.
function unitPrice(variant, qty) {
  let price = variant.price;
  for (const t of variant.tiers || []) if (qty >= t.minQty) price = t.price;
  return price;
}

module.exports = { catalog, unitPrice };
