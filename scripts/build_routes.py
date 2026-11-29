"""Builds data/delivery_routes.json: road distance from the Auburn warehouse and whether the fastest
route there or back uses a toll road, for every postcode within 80 km (straight line).

Routes come from the free OSRM route planner (OpenStreetMap data, fastest route by time):
    python3 scripts/build_routes.py fetch routes.json      # ~1 request/second, resumable
    python3 scripts/build_routes.py build routes.json      # writes data/delivery_routes.json

Toll roads are recognised from the road numbers and names on the route (Sydney toll roads, Nov 2026).
Re-run when toll roads change (e.g. a new motorway opens) and check the summary it prints.
"""
import json, math, os, sys, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGIN = (151.02676, -33.85187)  # 60-68 Hampstead Road, Auburn (lng, lat)
MAX_KM = 80

# Road numbers that are tolled wherever you drive on them.
TOLL_REFS = {'M2', 'M6', 'M7', 'M8'}
# Road names that are tolled (some only in one direction; routes are checked both ways).
TOLL_NAMES = ['Lane Cove Tunnel', 'NorthConnex', 'Cross City Tunnel', 'Eastern Distributor', 'Sydney Harbour Tunnel',
              'Sydney Harbour Bridge', 'Bradfield Highway', 'WestConnex', 'Rozelle Interchange', 'Iron Cove Link',
              'Hills Motorway', 'Westlink', 'M4 East', 'M4-M5 Link']
M4_TOLL_WEST_LNG = 151.003   # M4 is tolled east of Church Street, Parramatta
M5_TOLL_POINT_LNG = 150.955  # M5 South-West Motorway toll point (Hammondville); M5 East is toll-free


def km_straight(lng, lat):
    r = math.radians
    dla, dlo = r(lat - ORIGIN[1]), r(lng - ORIGIN[0])
    h = math.sin(dla / 2) ** 2 + math.cos(r(ORIGIN[1])) * math.cos(r(lat)) * math.sin(dlo / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def route(a, b):
    url = f"https://router.project-osrm.org/route/v1/driving/{a[0]},{a[1]};{b[0]},{b[1]}?overview=false&steps=true"
    for t in range(5):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                d = json.load(r)
            if d.get('code') != 'Ok':
                return {'error': d.get('code')}
            r0 = d['routes'][0]
            steps = []
            for s in r0['legs'][0]['steps']:
                lng = [i['location'][0] for i in s['intersections']]
                steps.append([s.get('ref') or '', s['name'], round(s['distance']), round(min(lng), 4), round(max(lng), 4)])
            return {'km': round(r0['distance'] / 1000, 1), 'min': round(r0['duration'] / 60), 'steps': steps}
        except Exception:
            time.sleep(3 + 3 * t)
    return {'error': 'failed'}


def fetch(path):
    pcs = json.load(open(os.path.join(ROOT, 'data/postcodes.json')))
    out = json.load(open(path)) if os.path.exists(path) else {}
    todo = sorted((p for p in pcs.items() if km_straight(p[1]['lng'], p[1]['lat']) <= MAX_KM), key=lambda p: km_straight(p[1]['lng'], p[1]['lat']))
    for n, (pc, v) in enumerate(todo, 1):
        if pc in out and 'error' not in out[pc]['to'] and 'error' not in out[pc]['back']:
            continue
        dest = (v['lng'], v['lat'])
        out[pc] = {'to': route(ORIGIN, dest), 'back': route(dest, ORIGIN)}
        time.sleep(1.1)
        if n % 20 == 0:
            json.dump(out, open(path, 'w')); print(n, '/', len(todo), flush=True)
    json.dump(out, open(path, 'w')); print('done', len(out))


def toll_roads(steps):
    found = []
    for ref, name, dist, lo, hi in steps:
        refs = {x.strip() for x in ref.split(';') if x.strip()}
        hit = None
        if refs & TOLL_REFS:
            hit = sorted(refs & TOLL_REFS)[0]
        elif 'M4' in refs and hi > M4_TOLL_WEST_LNG:
            hit = 'M4'
        elif 'M5' in refs and lo < M5_TOLL_POINT_LNG < hi:
            hit = 'M5 (South-West Motorway)'
        for n in TOLL_NAMES:
            if n.lower() in name.lower():
                hit = n
        if hit and hit not in found:
            found.append(hit)
    return found


def build(path):
    raw = json.load(open(path))
    out = {}
    for pc, r in sorted(raw.items()):
        if 'error' in r['to'] or 'error' in r['back']:
            continue
        roads = toll_roads(r['to']['steps'] + r['back']['steps'])
        out[pc] = {'km': r['to']['km'], 'toll': bool(roads), 'tollRoads': roads}
    data = {'_about': 'Built by scripts/build_routes.py from OSRM (OpenStreetMap) fastest routes from Auburn, there and back. '
                      'km = road distance one way; toll = the route either way uses a toll road.',
            'built': time.strftime('%Y-%m-%d'), 'postcodes': out}
    json.dump(data, open(os.path.join(ROOT, 'data/delivery_routes.json'), 'w'), separators=(',', ':'))
    tolled = sum(1 for v in out.values() if v['toll'])
    print(f'{len(out)} postcodes, {tolled} use a toll road')


if __name__ == '__main__':
    {'fetch': fetch, 'build': build}[sys.argv[1]](sys.argv[2])
