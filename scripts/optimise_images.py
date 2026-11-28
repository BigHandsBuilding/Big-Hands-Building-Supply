#!/usr/bin/env python3
"""Shrink product photos for the web: max 1000px, JPEG quality 82, transparent areas filled white.

Rewrites image paths in data/catalog.json and the HTML pages to the new .jpg files.
Run after import_shopify.py (it calls this automatically).
"""
import glob, json, os, re
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMG_DIR = os.path.join(ROOT, 'public', 'img', 'products')
MAX = 1000


def main():
    renamed = {}
    before = after = 0
    for path in sorted(glob.glob(os.path.join(IMG_DIR, '*'))):
        name, ext = os.path.splitext(os.path.basename(path))
        if ext.lower() not in ('.png', '.jpg', '.jpeg', '.webp', '.gif'):
            continue
        before += os.path.getsize(path)
        out = os.path.join(IMG_DIR, name + '.jpg')
        with Image.open(path) as im:
            im.load()
            if im.mode in ('RGBA', 'LA', 'P'):
                im = im.convert('RGBA')
                bg = Image.new('RGB', im.size, (255, 255, 255))
                bg.paste(im, mask=im.split()[-1])
                im = bg
            else:
                im = im.convert('RGB')
            im.thumbnail((MAX, MAX))
            im.save(out + '.tmp', 'JPEG', quality=82, optimize=True, progressive=True)
        os.replace(out + '.tmp', out)
        if path != out:
            os.remove(path)
            renamed[f'/img/products/{name}{ext}'] = f'/img/products/{name}.jpg'
        after += os.path.getsize(out)

    files = [os.path.join(ROOT, 'data', 'catalog.json')] + glob.glob(os.path.join(ROOT, 'public', '*.html'))
    for f in files:
        s = open(f, encoding='utf8').read()
        s2 = re.sub(r'/img/products/[\w.-]+', lambda m: renamed.get(m.group(0), m.group(0)), s)
        if s2 != s:
            open(f, 'w', encoding='utf8').write(s2)
    print(f'Images: {before / 1e6:.1f} MB -> {after / 1e6:.1f} MB ({len(renamed)} converted to .jpg)')


if __name__ == '__main__':
    main()
