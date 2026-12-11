// Promotions (sales) set by office staff in the dashboard, stored in Supabase.
// The same rules are mirrored in public/app.js so the shop shows the price the checkout charges.
const SUPABASE_URL = 'https://aynhkquiqziiyzpadqme.supabase.co';
const SUPABASE_KEY = 'sb_publishable__WDdYGSR175rQKCWMEkbsQ_20hH5azp';

// Today's date in Sydney as YYYY-MM-DD (promotions start and end on Sydney dates).
const sydneyToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());

let cache = { at: 0, list: [] };
// Promotions running today. Cached for a minute; if Supabase can't be reached, the last list is used.
async function activePromotions() {
  if (Date.now() - cache.at < 60000) return cache.list;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/promotions?select=id,name,percent,scope,categories,handles,starts_on,ends_on,qty_tiers,unit_label&active=eq.true`,
      { headers: { apikey: SUPABASE_KEY }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const today = sydneyToday();
    const list = (await r.json()).filter((p) => p.starts_on <= today && (!p.ends_on || p.ends_on >= today))
      .map(({ qty_tiers, unit_label, ...p }) => {
        const tiers = (Array.isArray(qty_tiers) ? qty_tiers : []).map((t) => ({ min: Number(t.min), percent: Number(t.percent) }))
          .filter((t) => t.min >= 1 && t.percent > 0 && t.percent <= 90).sort((a, b) => a.min - b.min);
        return { ...p, percent: tiers.length ? Math.max(...tiers.map((t) => t.percent)) : Number(p.percent), tiers: tiers.length ? tiers : null, unit: unit_label || '' };
      });
    cache = { at: Date.now(), list };
  } catch (e) {
    console.error('promotions load failed:', e.message);
    cache.at = Date.now() - 45000; // try again in ~15 seconds
  }
  return cache.list;
}

// The best promotion that applies to a product, or null.
function promoFor(product, promos) {
  let best = null, flat = null;
  for (const p of promos || []) {
    const hit = p.scope === 'all' || (p.scope === 'products' && p.handles.includes(product.handle)) ||
      (p.scope === 'categories' && p.categories.some((c) => product.categories.includes(c)));
    if (hit && (!best || p.percent > best.percent)) best = p;
    if (hit && !p.tiers && (!flat || p.percent > flat.percent)) flat = p;
  }
  return best && { id: best.id, name: best.name, percent: best.percent, ends: best.ends_on, tiers: best.tiers || null, unit: best.unit || '',
    floor: best.tiers && flat ? flat.percent : 0, floorName: best.tiers && flat ? flat.name : '' };
}

module.exports = { activePromotions, promoFor, sydneyToday };
