// Delivery fee calculator, following Big Hands' delivery fee rules (data/delivery_rules.json).
// Distance and toll use come from the fastest road route (data/delivery_routes.json); postcodes
// missing from it fall back to straight-line distance from Auburn x a road factor.
const rules = require('../data/delivery_rules.json');
const postcodes = require('../data/postcodes.json');
let routes = {};
try { routes = require('../data/delivery_routes.json').postcodes || {}; } catch { /* not built yet */ }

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
 * truck: 'standard' (website), or 'crane' / 'factory' (chosen by office staff).
 * Returns { ok, postcode, suburbs, region, km, zone, category, truck, toll, tollRoads, feeExGst, fee, payOnline, message }.
 */
function quote(postcode, lines, truck = 'standard') {
  const pc = String(postcode || '').trim();
  const place = postcodes[pc];
  if (!/^\d{4}$/.test(pc) || !place) return { ok: false, message: 'We couldn’t find that postcode. We deliver in NSW — please check it, or call us on 1300 242 799.' };
  const t = rules.trucks[truck] ? truck : 'standard', T = rules.trucks[t];
  const route = routes[pc];
  const dist = route ? route.km : Math.round(km(rules.origin, place) * rules.roadFactor * 10) / 10;
  const toll = route ? route.toll : false;
  const tollExtra = toll && t !== 'factory' ? rules.toll.extraExGst : 0;
  const tollText = tollExtra ? ` + toll roads ($${rules.toll.extraExGst} + GST)` : '';
  const base = { ok: true, postcode: pc, suburbs: place.suburbs, region: place.region, km: dist, kmSource: route ? 'road' : 'estimate',
                 toll, tollRoads: route ? route.tollRoads : [], truck: t, truckName: T.name };
  const done = (o) => ({ ...base, ...o, fee: o.feeExGst == null ? null : round2(o.feeExGst * (1 + rules.gstRate)) });

  if (t === 'factory') return done({ zone: 'Factory direct', category: 'factory', feeExGst: T.flatExGst, payOnline: true, message: 'Factory direct delivery (flat rate)' });
  const zone = rules.zones.find((z) => dist <= z.maxKm);
  if (zone && t === 'crane') return done({ zone: zone.name, category: 'crane', feeExGst: T.rates[String(zone.maxKm)] + tollExtra, payOnline: true, message: `Crane truck – ${zone.name}${tollText}` });
  if (zone) {
    const category = categoryFor(lines).reduce((best, c) => (zone.rates[c] > zone.rates[best] ? c : best), 'normal');
    return done({ zone: zone.name, category, feeExGst: zone.rates[category] + tollExtra, payOnline: true, message: `${zone.name}${tollText}` });
  }
  if (t === 'crane') return done({ zone: 'Over 30 km', category: 'crane', feeExGst: null, payOnline: false, message: `About ${Math.round(dist)} km from Auburn — crane truck deliveries over 30 km are priced by our office.` });
  const cats = categoryFor(lines);
  const feeExGst = Math.round(rules.beyond.perKmExGst * dist * (rules.beyond.roundTrip ? 2 : 1) + tollExtra);
  return done({ zone: 'Over 30 km', category: cats.includes('decking') ? 'decking' : cats.includes('long') ? 'long' : 'normal',
           feeExGst, payOnline: rules.beyond.payOnline,
           message: `About ${Math.round(dist)} km from Auburn${tollText} — delivery is priced by distance and confirmed by our office.` });
}

// One-way road km from the warehouse for a postcode (null if unknown).
function roadKm(postcode) {
  const pc = String(postcode || '').trim(), place = postcodes[pc];
  if (routes[pc]) return routes[pc].km;
  return place ? Math.round(km(rules.origin, place) * rules.roadFactor * 10) / 10 : null;
}

module.exports = { quote, rules, roadKm };
