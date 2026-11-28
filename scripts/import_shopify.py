#!/usr/bin/env python3
"""Import the live Shopify catalogue into data/catalog.json and download images.

Usage (from the project root):  python3 scripts/import_shopify.py
Re-run any time to refresh products/prices from the current Shopify store.
"""
import json, os, re, sys, time, urllib.request, urllib.parse
from html.parser import HTMLParser

STORE = 'https://bighandsbuildingsupplies.com.au'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMG_DIR = os.path.join(ROOT, 'public', 'img', 'products')
MAX_IMAGES = 6

# Top-level categories in the order of the current site's menu. Roof has sub-categories.
CATEGORIES = [
    ('accessories', 'Accessories', 'Everything you need to complete your build, from fixings to finishes'),
    ('structural-product', 'Structural Products', 'Strong, reliable materials that form the backbone of any project'),
    ('fencing', 'Fencing', 'Durable and stylish fencing solutions for every property type'),
    ('outdoor-living', 'Outdoor Living', 'Create the perfect outdoor space with our premium living products'),
    ('coolroom', 'Coolroom', 'High-performance panels and components for temperature-controlled spaces'),
    ('insulated-wall-panel', 'Insulated Wall Panel', 'Strong, durable, and easy to install wall panel solutions, perfect for residential, commercial, and industrial projects.'),
    ('gutter-fascia', 'Gutter & Fascia', 'Quality guttering and fascia systems for long-lasting roof protection'),
    ('roof', 'Roof', 'Trusted roofing products for strength, style, and weather resistance.'),
]
SUBCATEGORIES = {'roof': [('colorbond-roofing', 'Colorbond Roofing'), ('polycarbonate', 'Polycarbonate'), ('insulated-roof', 'Insulated Roof')]}


def get(url, binary=False):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (catalogue import)'})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read()
                return data if binary else json.loads(data)
        except Exception as e:
            if attempt == 2:
                raise
            time.sleep(1 + attempt)


class Sanitizer(HTMLParser):
    """Keep only simple formatting tags from Shopify product descriptions."""
    ALLOWED = {'p', 'br', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'h3', 'h4', 'table', 'tr', 'td', 'th', 'tbody', 'thead'}
    MAP = {'h1': 'h3', 'h2': 'h3', 'h5': 'h4', 'h6': 'h4'}

    def __init__(self):
        super().__init__(convert_charrefs=True); self.out = []; self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'iframe'): self.skip += 1; return
        tag = self.MAP.get(tag, tag)
        if tag in self.ALLOWED and not self.skip: self.out.append(f'<{tag}>')

    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'iframe'): self.skip = max(0, self.skip - 1); return
        tag = self.MAP.get(tag, tag)
        if tag in self.ALLOWED and tag != 'br' and not self.skip: self.out.append(f'</{tag}>')

    def handle_data(self, data):
        if not self.skip:
            self.out.append(data.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;'))


def clean_html(s):
    p = Sanitizer(); p.feed(s or ''); html = ''.join(p.out)
    html = re.sub(r'<(p|li|h3|h4)>\s*</\1>', '', html)
    return re.sub(r'\s+', ' ', html).strip()


def plain(s, n=160):
    t = re.sub(r'<[^>]+>', ' ', s); t = re.sub(r'\s+', ' ', t).strip()
    return t if len(t) <= n else t[:n].rsplit(' ', 1)[0] + '…'


def local_image(src, handle, i):
    path = urllib.parse.urlparse(src).path            # /s/files/1/…/files/NAME.jpg
    name = path.rsplit('/', 1)[-1]
    ext = os.path.splitext(name)[1].lower() or '.jpg'
    fname = f'{handle}-{i}{ext}'
    dest = os.path.join(IMG_DIR, fname)
    optimised = os.path.join(IMG_DIR, f'{handle}-{i}.jpg')
    if os.path.exists(optimised):
        return f'/img/products/{handle}-{i}.jpg'
    if not os.path.exists(dest):
        # Fetch through the store's own domain, resized to 1000px wide.
        url = f'{STORE}/cdn/shop/files/{urllib.parse.quote(name)}?width=1000'
        try:
            data = get(url, binary=True)
        except Exception:
            data = get(src, binary=True)
        with open(dest, 'wb') as f: f.write(data)
    return f'/img/products/{fname}'


def main():
    os.makedirs(IMG_DIR, exist_ok=True)
    products, page = [], 1
    while True:
        batch = get(f'{STORE}/products.json?limit=250&page={page}')['products']
        if not batch: break
        products += batch; page += 1

    membership = {}
    for handle, *_ in CATEGORIES + [(h, n) for subs in SUBCATEGORIES.values() for h, n in subs]:
        for p in get(f'{STORE}/collections/{handle}/products.json?limit=250')['products']:
            membership.setdefault(p['handle'], []).append(handle)

    out = []
    for p in products:
        imgs = [local_image(im['src'], p['handle'], i) for i, im in enumerate(p['images'][:MAX_IMAGES])]
        img_by_id = {im['id']: imgs[i] for i, im in enumerate(p['images'][:MAX_IMAGES])}
        options = [o['name'] for o in p['options'] if not (o['name'] == 'Title' and o['values'] == ['Default Title'])]
        variants = []
        for v in p['variants']:
            vals = [v.get(f'option{i}') for i in range(1, 4) if v.get(f'option{i}')]
            variants.append({
                'id': str(v['id']),
                'title': v['title'] if options else p['title'],
                'options': vals if options else [],
                'price': round(float(v['price']), 2),
                'compareAt': round(float(v['compare_at_price']), 2) if v.get('compare_at_price') else None,
                'available': bool(v['available']),
                'sku': v.get('sku') or '',
                'image': img_by_id.get((v.get('featured_image') or {}).get('id')),
            })
        desc = clean_html(p['body_html'])
        out.append({
            'handle': p['handle'],
            'title': p['title'],
            'categories': membership.get(p['handle'], []),
            'description': desc,
            'summary': plain(desc),
            'options': options,
            'variants': variants,
            'images': imgs,
        })
        print(f"  {p['handle']}: {len(variants)} variants, {len(imgs)} images", file=sys.stderr)

    catalog = {
        'importedFrom': STORE,
        'importedAt': time.strftime('%Y-%m-%d'),
        'categories': [{'handle': h, 'title': t, 'description': d,
                        'children': [{'handle': ch, 'title': ct} for ch, ct in SUBCATEGORIES.get(h, [])]}
                       for h, t, d in CATEGORIES],
        'products': out,
    }
    os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
    with open(os.path.join(ROOT, 'data', 'catalog.json'), 'w') as f:
        json.dump(catalog, f, indent=1, ensure_ascii=False)
    print(f'Imported {len(out)} products.', file=sys.stderr)
    # Shrink photos and point the catalogue at the optimised files.
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import optimise_images
    optimise_images.main()


if __name__ == '__main__':
    main()
