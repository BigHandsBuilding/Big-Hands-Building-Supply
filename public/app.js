// Shared layout, catalogue loading and cart logic used by every page.
const SITE = {
  name: 'Big Hands Building Supplies',
  phone: '1300 242 799',
  email: 'info@bighandsbuildingsupplies.com.au',
  address: '60-68 Hampstead Road, Auburn, NSW 2144',
  addressNote: 'Opposite the Harvey Norman flagship store',
  hours: [['Monday – Friday', '7:00am – 4:30pm'], ['Saturday', '7:30am – 1:30pm'], ['Sunday', 'Closed'], ['Public holidays', 'Closed']],
  notice: 'We will be closed from 25 December 2026 and will reopen on 11 January 2027.', // set to '' to hide
};

const money = (n) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const qs = (k) => new URLSearchParams(location.search).get(k);

/* ---------- Catalogue ---------- */
let _catalog;
async function getCatalog() {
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
  if (promo.tiers && promo.tiers.length) return promo.tiers.reduce((pc, t) => (qty >= t.min ? Math.max(pc, t.percent) : pc), 0);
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
  let best = null;
  for (const p of promos || []) {
    const hit = p.scope === 'all' || (p.scope === 'products' && p.handles.includes(product.handle)) ||
      (p.scope === 'categories' && p.categories.some((c) => product.categories.includes(c)));
    if (hit && (!best || p.percent > best.percent)) best = p;
  }
  return best && { id: best.id, name: best.name, percent: best.percent, ends: best.ends_on, tiers: best.tiers || null, unit: best.unit || '' };
}
// "20+ sheets 10% off · 30+ sheets 15% off"
const tierText = (promo) => (promo.tiers || []).map((t) => `${t.min}+ ${promo.unit || 'items'} ${t.percent}% off`).join(' · ');
const salePrice = (v) => unitPrice(v, 1);
function priceHtml(p) {
  const i = priceInfo(p);
  if (i.onRequest) return '<span class="price" style="font-size:16px">Price on request</span>';
  return `<span class="price">${i.from ? '<small>From </small>' : ''}${money(i.min)}</span>` +
    (p.promo ? (p.promo.tiers ? ` <span class="sale-tag">Buy more, save up to ${p.promo.percent}%</span>` : ` <s class="muted">${money(i.was)}</s> <span class="sale-tag">${p.promo.percent}% off</span>`) : '');
}
function productCard(p) {
  const url = `/product?handle=${encodeURIComponent(p.handle)}`;
  const single = p.variants.length === 1 && p.variants[0].price > 0 && p.variants[0].available;
  const btn = single
    ? `<button class="btn" onclick="Cart.add('${esc(p.variants[0].id)}')">Add to cart</button>`
    : `<a class="btn ghost" href="${url}">${priceInfo(p).onRequest ? 'Request a quote' : 'Select options'}</a>`;
  return `<div class="card">
    <a class="thumb" href="${url}"><img src="${esc(p.images[0] || '/img/logo.png')}" alt="${esc(p.title)}" loading="lazy"></a>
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
  save(items) { try { localStorage.setItem('bh_cart_v2', JSON.stringify(items)); } catch {} renderCartCount(); },
  add(variantId, qty = 1) {
    const items = Cart.get();
    const row = items.find((i) => i.variantId === variantId);
    row ? (row.qty += qty) : items.push({ variantId, qty });
    Cart.save(items);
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
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2500);
}

/* ---------- Header / footer ---------- */
// True if a login session is stored in this browser (the account pages check it properly).
function isLoggedIn() {
  try { return Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)); } catch { return false; }
}

async function renderChrome() {
  const header = `
    ${SITE.notice ? `<div class="notice-bar">${esc(SITE.notice)}</div>` : ''}
    <header class="site">
      <div class="wrap row">
        <button class="menu-toggle" aria-label="Menu" onclick="document.querySelector('nav.main').classList.toggle('open')">☰</button>
        <a class="logo" href="/"><img src="/img/logo.png" alt="Big Hands Building Supply"></a>
        <form class="search" action="/shop"><input name="q" type="search" placeholder="Search products…" value="${esc(qs('q') || '')}"><button>Search</button></form>
        <div class="head-actions">
          <a class="phone" href="tel:${SITE.phone.replace(/\s/g, '')}" aria-label="Call us on ${SITE.phone}">📞 ${SITE.phone}</a>
          <a class="cart-link" id="account-link" href="/account">👤 ${isLoggedIn() ? 'My account' : 'Log in'}</a>
          <a class="cart-link" href="/cart">🛒 Cart<span class="badge" id="cart-count">0</span></a>
        </div>
      </div>
      <nav class="main"><div class="wrap">
        <a href="/">Home</a>
        <div class="dd" tabindex="0"><span>Our Products ▾</span><div class="dd-menu" id="nav-cats"><a href="/shop">All Products</a></div></div>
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
        <div><img src="/img/logo.png" alt="" style="height:70px;background:#fff;border-radius:4px;padding:4px"><p>${esc(SITE.addressNote.replace('Opposite', 'We are conveniently located in Auburn, just opposite'))}.</p></div>
        <div><h4>Quick Links</h4><a href="/">Home</a><a href="/about">About Us</a><a href="/shop">Shop</a><a href="/installation-guides">Installation Guides</a><a href="/projects">Projects</a><a href="/contact">Contact Us</a><a href="/contact#quote">Get a Quote</a><a href="/post-job">Find an installer</a><a href="/tradie">Tradie login</a><a href="/connection-terms">Installer connection terms</a><a href="/policies">Delivery &amp; returns</a></div>
        <div><h4>Products</h4><div id="foot-cats"></div></div>
        <div><h4>Contact Info</h4><p>📍 ${esc(SITE.address)}</p><a href="mailto:${SITE.email}">✉ ${SITE.email}</a><a href="tel:${SITE.phone.replace(/\s/g, '')}">📞 ${SITE.phone}</a><p style="margin-top:10px">🕒 ${SITE.hours.map(([d, h]) => `${d}: ${h}`).join('<br>')}</p></div>
      </div>
      <div class="copy"><span>© ${new Date().getFullYear()} Big Hands Building Supply Australia Pty Ltd · ABN 36 617 480 396. All prices in AUD and include GST.</span><span>Secure payments by Stripe</span></div>
    </div></footer>`;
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

/* ---------- Product search ---------- */
// Word-by-word search that understands common trade spellings (colourbond, trimdek, alum, pc, galv…).
// Every word must match somewhere (title, options, description or category); title matches rank first.
// If nothing matches every word, the closest matches are returned instead (exact: false).
const SEARCH_SYN = {
  colourbond: ['colorbond'], colorbond: ['colorbond'], trimdek: ['trimdeck'], trimdeck: ['trimdeck'], corro: ['corrugated'], corrugate: ['corrugated'],
  alum: ['aluminium'], ali: ['aluminium'], aluminum: ['aluminium'], poly: ['polycarbonate'], polycarb: ['polycarbonate'], pc: ['polycarbonate'],
  multiwall: ['twinwall'], twin: ['twinwall'], galv: ['galvanised', 'galvanized'], galvanised: ['galvanised', 'galvanized'], galvanized: ['galvanised', 'galvanized'],
  gazebo: ['gazebo', 'gazabo'], silicon: ['silicone'], gray: ['grey'], color: ['colour', 'color'], colour: ['colour', 'color'], sandwich: ['insulated'],
  downpipe: ['downpipe', 'down pipe'], guttering: ['gutter'], louvre: ['louver', 'slat'], louver: ['slat'], fencing: ['fence'], insulation: ['insulated'],
  wpc: ['wpc', 'composite'], composite: ['composite'], coolroom: ['cool room', 'coolroom'], screws: ['screw'],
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
