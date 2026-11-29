// Delivery fee calculator, following Big Hands' delivery fee rules (data/delivery_rules.json).
// Distance is estimated from the delivery postcode: straight-line distance from Auburn x a road factor.
const rules = require('../data/delivery_rules.json');
const postcodes = require('../data/postcodes.json');

const round2 = (n) => Math.round(n * 100) / 100;
function km(a, b) {
  const R = 6371, rad = (d) => (d * Math.PI) / 180;
  const dLa = rad(b.lat - a.lat), dLo = rad(b.lng - a.lng);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// Longest length in metres mentioned in a variant's options (e.g. "6.5m", "7.2m*1.2m"), ignoring "mm".
function lengthM(variant) {
  let max = 0;
  for (const o of variant.options || []) for (const m of String(o).matchAll(/(\d+(?:\.\d+)?)\s*m(?![m\w])/gi)) max = Math.max(max, parseFloat(m[1]));
  return max;
}
// Which rate column applies to these cart lines: "decking", "long" (panels / PC / twinwall 6 m or longer) or "normal".
function categoryFor(lines) {
  const cats = new Set(['normal']);
  for (const { product, variant } of lines) {
    if (rules.categories.decking.handles.includes(product.handle)) cats.add('decking');
    const long = rules.categories.long;
    if (long.handles.includes(product.handle) && lengthM(variant) >= long.minLengthM) cats.add('long');
  }
  return [...cats];
}

/**
 * Quote delivery to a postcode for the given cart lines ([{product, variant, quantity}]).
 * Returns { ok, postcode, suburbs, region, km, zone, category, feeExGst, fee, northWest, payOnline, message }.
 */
function quote(postcode, lines) {
  const pc = String(postcode || '').trim();
  const place = postcodes[pc];
  if (!/^\d{4}$/.test(pc) || !place) return { ok: false, message: 'We couldn’t find that postcode. We deliver in NSW — please check it, or call us on 1300 242 799.' };
  const est = Math.round(km(rules.origin, place) * rules.roadFactor * 10) / 10;
  const cats = categoryFor(lines);
  const northWest = rules.northWest.regions.includes(place.region);
  const nwExtra = northWest ? rules.northWest.extraExGst : 0;
  const base = { ok: true, postcode: pc, suburbs: place.suburbs, region: place.region, km: est, northWest };
  const zone = rules.zones.find((z) => est <= z.maxKm);
  if (zone) {
    const category = cats.reduce((best, c) => (zone.rates[c] > zone.rates[best] ? c : best), 'normal');
    const feeExGst = zone.rates[category] + nwExtra;
    return { ...base, zone: zone.name, category, feeExGst, fee: round2(feeExGst * (1 + rules.gstRate)), payOnline: true,
             message: `${zone.name}${northWest ? ' (north/west +$' + rules.northWest.extraExGst + ' + GST)' : ''}` };
  }
  const exGst = rules.beyond.perKmExGst * est * (rules.beyond.roundTrip ? 2 : 1) + nwExtra;
  const feeExGst = Math.round(exGst);
  return { ...base, zone: 'Over 30 km', category: cats.includes('decking') ? 'decking' : cats.includes('long') ? 'long' : 'normal',
           feeExGst, fee: round2(feeExGst * (1 + rules.gstRate)), payOnline: rules.beyond.payOnline,
           message: `About ${Math.round(est)} km from Auburn — delivery is priced by distance and confirmed by our office.` };
}

module.exports = { quote, rules };
