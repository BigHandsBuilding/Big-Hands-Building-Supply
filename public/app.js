// Shared layout, catalogue loading and cart logic used by every page.
const SITE = {
  name: 'Big Hands Building Supplies',
  phone: '1300 242 799',
  email: 'info@bighandsbuildingsupplies.com.au',
  address: '60-68 Hampstead Road, Auburn, NSW 2144',
  addressNote: 'Opposite the Harvey Norman flagship store',
  hours: [['Monday – Friday', '7:00am – 4:30pm'], ['Saturday', '7:30am – 1:30pm'], ['Sunday', 'Closed'], ['Public holidays', 'Closed']],
  notice: 'We will be closed from 25 December 2026 and will reopen on 11 January 2027.', // set to '' to hide
  closed: ['2026-12-25', '2027-01-10'], // first and last day of the holiday closure (for the "Open now" badge)
};
// "Open now · until 4:30pm" / "Closed · opens Monday 7am", in Sydney time, from the trading hours above.
function openStatus(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`, min = +parts.hour * 60 + +parts.minute;
  const W = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], dow = W.indexOf(parts.weekday);
  const hrs = (d) => d === 0 ? null : d === 6 ? [450, 810] : [420, 990];
  const t = (m) => { const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? ':' + String(mm).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`; };
  if (SITE.closed && day >= SITE.closed[0] && day <= SITE.closed[1]) {
    const back = new Date(SITE.closed[1] + 'T12:00:00Z'); back.setUTCDate(back.getUTCDate() + 1);
    return { open: false, text: `Closed for the holidays · back ${back.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', timeZone: 'UTC' })}` };
  }
  const h = hrs(dow);
  if (h && min >= h[0] && min < h[1]) return { open: true, text: `Open now · until ${t(h[1])}` };
  if (h && min < h[0]) return { open: false, text: `Closed · opens today ${t(h[0])}` };
  for (let i = 1; i <= 7; i++) { const d = (dow + i) % 7, x = hrs(d); if (x) return { open: false, text: `Closed · opens ${i === 1 ? 'tomorrow' : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]} ${t(x[0])}` }; }
  return { open: false, text: 'Closed' };
}

const money = (n) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const qs = (k) => new URLSearchParams(location.search).get(k);

/* ---------- Catalogue ---------- */
// Smaller copy of our own product/project photos for grids and cards (full size still used in galleries and lightboxes).
// src + srcset so phones get the small copy and big/retina screens still get the sharp original.
const imgSrc = (src, sizes) => thumb(src) === src ? `src="${esc(src)}"` : `src="${esc(thumb(src))}" srcset="${esc(thumb(src))} ${/\/projects\//.test(src) ? 800 : 640}w, ${esc(src)} 1600w" sizes="${sizes}"`;
const thumb = (src) => /^\/img\/(products|projects)\/[^?]+\.(jpe?g|png|webp)$/i.test(src || '') ? src.replace(/^\/img\//, '/img/thumbs/').replace(/\.(png|webp|jpeg)$/i, '.jpg') : src;
let _catalog, _catalogP;
// One download per page, even when the header and the page ask for the catalogue at the same moment.
function getCatalog() {
  if (!_catalogP) _catalogP = loadCatalog().catch((e) => { _catalogP = null; throw e; });
  return _catalogP;
}
async function loadCatalog() {
  if (!_catalog) {
    _catalog = await fetch('/api/catalog').then((r) => r.json());
    _catalog.byHandle = Object.fromEntries(_catalog.products.map((p) => [p.handle, p]));
    _catalog.variants = {};
    for (const p of _catalog.products) {
      const promo = promoFor(p, _catalog.promotions);
      if (promo) p.promo = promo;
      for (const v of p.variants) { if (promo) v.promo = promo; _catalog.variants[v.id] = { product: p, variant: v }; }
    }
  }
  return _catalog;
}
function categoryTitle(cat, handle) {
  for (const c of cat.categories) {
    if (c.handle === handle) return c.title;
    const ch = c.children.find((x) => x.handle === handle);
    if (ch) return ch.title;
  }
  return 'All Products';
}
function priceInfo(p) {
  const priced = p.variants.filter((v) => v.price > 0);
  if (!priced.length) return { onRequest: true };
  const prices = priced.map((v) => salePrice(v));
  const min = Math.min(...prices), max = Math.max(...prices);
  const was = p.promo ? Math.min(...priced.map((v) => v.price)) : null;
  return { min, max, from: min !== max, was };
}
const inStock = (p) => p.variants.some((v) => v.available);
// Unit price for a quantity: bulk tiers (e.g. silicone by the box) and promotions. Mirrors lib/catalog.js.
// Promotions and bulk tiers don't stack: the lower price wins.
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
// Best running promotion for a product (mirrors lib/promotions.js).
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
// "20+ sheets 10% off · 30+ sheets 15% off"
const tierText = (promo) => (promo.tiers || []).map((t) => `${t.min}+ ${promo.unit || 'items'} ${t.percent}% off`).join(' · ');
const salePrice = (v) => unitPrice(v, 1);
function priceHtml(p) {
  const i = priceInfo(p);
  if (i.onRequest) return '<span class="price" style="font-size:16px">Price on request</span>';
  return `<span class="price">${i.from ? '<small>From </small>' : ''}${money(i.min)}</span>` +
    (p.promo ? (p.promo.tiers ? (p.promo.floor ? ` <s class="muted">${money(i.was)}</s> <span class="sale-tag">${p.promo.floor}% off · buy more, save up to ${p.promo.percent}%</span>` : ` <span class="sale-tag">Buy more, save up to ${p.promo.percent}%</span>`) : ` <s class="muted">${money(i.was)}</s> <span class="sale-tag">${p.promo.percent}% off</span>`) : '');
}
function productCard(p) {
  const url = `/product?handle=${encodeURIComponent(p.handle)}`;
  const single = p.variants.length === 1 && p.variants[0].price > 0 && p.variants[0].available;
  const btn = single
    ? `<button class="btn" onclick="Cart.add('${esc(p.variants[0].id)}')">Add to cart</button>`
    : `<a class="btn ghost" href="${url}">${priceInfo(p).onRequest ? 'Request a quote' : 'Select options'}</a>`;
  return `<div class="card">
    <a class="thumb" href="${url}"><img src="${esc(thumb(p.images[0]) || '/img/logo.png')}" alt="${esc(p.title)}" loading="lazy"></a>
    <div class="body">
      <h3><a href="${url}">${esc(p.title)}</a></h3>
      <div>${priceHtml(p)}</div>
      <span class="stock ${inStock(p) ? '' : 'out'}">${inStock(p) ? 'In Stock' : 'Sold Out'}</span>
      ${btn}
    </div>
  </div>`;
}

/* ---------- Cart (stored in the browser) ---------- */
const Cart = {
  get() { try { return JSON.parse(localStorage.getItem('bh_cart_v2')) || []; } catch { return []; } },
  save(items) { let ok = true; try { localStorage.setItem('bh_cart_v2', JSON.stringify(items)); } catch { ok = false; } renderCartCount(); return ok; },
  add(variantId, qty = 1) {
    const items = Cart.get();
    const row = items.find((i) => i.variantId === variantId);
    row ? (row.qty += qty) : items.push({ variantId, qty });
    if (!Cart.save(items)) return toast('Your browser is blocking site storage (private mode or cookies turned off), so the cart can’t be saved. Please allow cookies for this site, or call us on <a href="tel:1300242799">1300 242 799</a> to order.');
    toast('Added to cart <a href="/cart">View cart →</a>');
  },
  set(variantId, qty) { Cart.save(Cart.get().map((i) => (i.variantId === variantId ? { ...i, qty } : i)).filter((i) => i.qty > 0)); },
  remove(variantId) { Cart.save(Cart.get().filter((i) => i.variantId !== variantId)); },
  clear() { Cart.save([]); },
  count() { return Cart.get().reduce((n, i) => n + i.qty, 0); },
};
function renderCartCount() {
  const el = document.getElementById('cart-count');
  if (el) el.textContent = Cart.count();
}
function toast(html) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.innerHTML = html; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), html.length > 120 ? 9000 : 2500);
}

/* ---------- Header / footer ---------- */
// True if a login session is stored in this browser (the account pages check it properly).
function isLoggedIn() {
  try { return Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)); } catch { return false; }
}

// Simple line icons used in the header and footer (inherit the text colour).
const icon = (d, size = 20) => `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
};
// Header account link contents (also used by auth.js once the login state is known).
const accountLinkHtml = (loggedIn) => `${icon(ICONS.user)}<span class="lbl">${loggedIn ? 'My account' : 'Log in'}</span>`;

async function renderChrome() {
  const header = `
    ${SITE.notice ? `<div class="notice-bar">${esc(SITE.notice)}</div>` : ''}
    <header class="site">
      <div class="wrap row">
        <button class="menu-toggle" aria-label="Menu" onclick="document.querySelector('nav.main').classList.toggle('open')">${icon(ICONS.menu, 24)}</button>
        <a class="logo" href="/"><img src="/img/logo.png" alt="Big Hands Building Supply"></a>
        <form class="search" action="/shop"><input name="q" type="search" placeholder="Search products…" value="${esc(qs('q') || '')}"><button aria-label="Search">${icon(ICONS.search, 18)}<span class="lbl">Search</span></button></form>
        <div class="head-actions">
          <a class="phone" href="tel:${SITE.phone.replace(/\s/g, '')}" aria-label="Call us on ${SITE.phone}">${icon(ICONS.phone)}<span class="lbl">${SITE.phone}</span></a>
          <a class="cart-link" id="account-link" href="/account">${accountLinkHtml(isLoggedIn())}</a>
          <a class="cart-link" href="/cart" aria-label="Cart">${icon(ICONS.cart)}<span class="lbl">Cart</span><span class="badge" id="cart-count">0</span></a>
        </div>
      </div>
      <nav class="main"><div class="wrap">
        <a href="/">Home</a>
        <div class="dd" tabindex="0"><span>Our Products ${icon(ICONS.chevron, 16)}</span><div class="dd-menu" id="nav-cats"><a href="/shop">All Products</a></div></div>
        <a href="/installation-guides">Installation Guides</a>
        <a href="/projects">Projects</a>
        <a href="/about">About Us</a>
        <a href="/contact">Contact Us</a>
        <a href="/contact#quote">Get a Quote</a>
      </div></nav>
    </header>`;
  const footer = `
    <footer class="site"><div class="wrap">
      <div class="cols">
        <div><img class="foot-logo" src="/img/logo.png" alt=""><p>${esc(SITE.addressNote.replace('Opposite', 'We are conveniently located in Auburn, just opposite'))}.</p>
          <p class="foot-status ${openStatus().open ? 'is-open' : ''}"><span class="dot"></span>${esc(openStatus().text)}</p>
          <a class="foot-dir" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(SITE.address)}" target="_blank" rel="noopener">${icon(ICONS.pin, 16)} Get directions →</a></div>
        <div><h4>Quick Links</h4><a href="/">Home</a><a href="/about">About Us</a><a href="/shop">Shop</a><a href="/installation-guides">Installation Guides</a><a href="/projects">Projects</a><a href="/contact">Contact Us</a><a href="/contact#quote">Get a Quote</a><a href="/post-job">Find an installer</a><a href="/tradie">Tradie login</a><a href="/connection-terms">Installer connection terms</a><a href="/policies">Delivery &amp; returns</a></div>
        <div><h4>Products</h4><div id="foot-cats"></div></div>
        <div class="foot-contact"><h4>Contact Info</h4><p>${icon(ICONS.pin, 18)}<span>${esc(SITE.address)}</span></p><a href="mailto:${SITE.email}">${icon(ICONS.mail, 18)}<span>${SITE.email}</span></a><a href="tel:${SITE.phone.replace(/\s/g, '')}">${icon(ICONS.phone, 18)}<span>${SITE.phone}</span></a><p>${icon(ICONS.clock, 18)}<span>${SITE.hours.map(([d, h]) => `${d}: ${h}`).join('<br>')}</span></p></div>
      </div>
      <div class="copy"><span>© ${new Date().getFullYear()} Big Hands Building Supply Australia Pty Ltd · ABN 36 617 480 396. All prices in AUD and include GST.</span><span>Secure payments by Stripe</span></div>
    </div><button type="button" class="to-top" aria-label="Back to top" onclick="scrollTo({top:0,behavior:'smooth'})">↑</button></footer>`;
  document.body.insertAdjacentHTML('afterbegin', header);
  document.body.insertAdjacentHTML('beforeend', footer);
  renderCartCount();
  const cat = await getCatalog();
  document.getElementById('nav-cats').insertAdjacentHTML('beforeend', cat.categories.map((c) =>
    `<a href="/shop?cat=${c.handle}">${esc(c.title)}</a>` + c.children.map((ch) => `<a class="sub" href="/shop?cat=${ch.handle}">${esc(ch.title)}</a>`).join('')).join(''));
  document.getElementById('foot-cats').innerHTML = cat.categories.map((c) => `<a href="/shop?cat=${c.handle}">${esc(c.title)}</a>`).join('');
}
document.addEventListener('DOMContentLoaded', renderChrome);

// Opening hours as a small table (contact page, policies).
const hoursHtml = () => `<table class="hours">${SITE.hours.map(([d, h]) => `<tr><td>${d}</td><td>${h}</td></tr>`).join('')}</table>`;

// Sizes in order (3m, 3.5m, 4.2m … 8m; 50mm before 75mm). Leaves the list alone unless every value starts with a number.
function sizeSort(vals) {
  const num = (v) => { const m = String(v).trim().match(/^(\d+(?:\.\d+)?)/); return m ? +m[1] : NaN; };
  return vals.every((v) => !isNaN(num(v))) ? [...vals].sort((a, b) => num(a) - num(b)) : vals;
}

/* ---------- Product search ---------- */
// Word-by-word search that understands common trade spellings (colourbond, trimdek, alum, pc, galv…).
// Every word must match somewhere (title, options, description or category); title matches rank first.
// If nothing matches every word, the closest matches are returned instead (exact: false).
const SEARCH_SYN = {
  colourbond: ['colorbond', 'colourbond'], colorbond: ['colorbond', 'colourbond'], trimdek: ['trimdeck'], trimdeck: ['trimdeck'], corro: ['corrugated'], corrugate: ['corrugated'],
  alum: ['aluminium'], ali: ['aluminium'], aluminum: ['aluminium'], poly: ['polycarbonate'], polycarb: ['polycarbonate'], pc: ['polycarbonate'],
  multiwall: ['twinwall'], twin: ['twinwall'], galv: ['galvanised', 'galvanized'], galvanised: ['galvanised', 'galvanized'], galvanized: ['galvanised', 'galvanized'],
  gazebo: ['gazebo', 'gazabo'], silicon: ['silicone'], gray: ['grey'], color: ['colour', 'color'], colour: ['colour', 'color'], sandwich: ['insulated'],
  downpipe: ['downpipe', 'down pipe'], guttering: ['gutter'], louvre: ['louver', 'slat'], louver: ['slat'], fencing: ['fence'], insulation: ['insulated'],
  wpc: ['wpc', 'composite'], composite: ['composite'], coolroom: ['cool room', 'coolroom'], screws: ['screw'],
  // What the job is called → what we sell for it.
  fence: ['fenc'], screen: ['slat', 'fenc'], tek: ['screw'], patio: ['roof panel', 'roofing sheet'], pergola: ['roof panel', 'roofing sheet', 'beam', 'post'],
  verandah: ['roof panel', 'roofing sheet'], veranda: ['roof panel', 'roofing sheet'], skylight: ['polycarbonate roofing', 'twinwall roofing'], deck: ['deck'],
};
function searchProducts(products, query) {
  const words = String(query).toLowerCase().replace(/[^a-z0-9.\s]+/g, ' ').split(/\s+/).filter((w) => w.length > 1 || /\d/.test(w));
  if (!words.length) return { list: products, exact: true };
  const alts = words.map((w) => {
    const base = w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
    return [...new Set([w, base, ...(SEARCH_SYN[w] || []), ...(SEARCH_SYN[base] || [])])];
  });
  const scored = products.map((p) => {
    const title = p.title.toLowerCase(), opts = p.variants.map((v) => v.title).join(' ').toLowerCase();
    const rest = (p.summary + ' ' + p.categories.join(' ').replace(/-/g, ' ')).toLowerCase();
    let hits = 0, score = 0;
    for (const a of alts) {
      const s = a.some((x) => title.includes(x)) ? 3 : a.some((x) => opts.includes(x)) ? 2 : a.some((x) => rest.includes(x)) ? 1 : 0;
      if (s) { hits++; score += s; }
    }
    return { p, hits, score };
  });
  const all = scored.filter((x) => x.hits === alts.length).sort((a, b) => b.score - a.score);
  if (all.length) return { list: all.map((x) => x.p), exact: true };
  const near = scored.filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits || b.score - a.score);
  return { list: near.map((x) => x.p), exact: false };
}

// Browser-tab icon on every page (the Big Hands logo).
if (!document.querySelector("link[rel~=icon]")) { const l = document.createElement("link"); l.rel = "icon"; l.type = "image/png"; l.href = "/img/favicon-64.png"; document.head.appendChild(l); }
