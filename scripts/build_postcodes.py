#!/usr/bin/env python3
"""Build data/postcodes.json (NSW + ACT postcodes with suburbs, coordinates and region) for the delivery calculator.

Source: https://github.com/matthewproctor/australianpostcodes (australian_postcodes.csv).
Usage:  python3 scripts/build_postcodes.py path/to/australian_postcodes.csv
"""
import csv, json, os, sys, statistics

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rows = [r for r in csv.DictReader(open(sys.argv[1], encoding='utf8'))
        if r['state'] in ('NSW', 'ACT') and r['lat'] not in ('', '0') and r['long'] not in ('', '0')]
by = {}
for r in rows:
    if r.get('type') and r['type'] not in ('Delivery Area', ''):  # skip PO boxes / LVRs where marked
        continue
    by.setdefault(r['postcode'], []).append(r)
out = {}
for pc, rs in sorted(by.items()):
    out[pc] = {
        'lat': round(statistics.median(float(r['lat']) for r in rs), 5),
        'lng': round(statistics.median(float(r['long']) for r in rs), 5),
        'region': rs[0]['sa4name'] or '',
        'suburbs': sorted({r['locality'].title() for r in rs}),
    }
json.dump(out, open(os.path.join(ROOT, 'data', 'postcodes.json'), 'w'), separators=(',', ':'))
print(len(out), 'postcodes written')
