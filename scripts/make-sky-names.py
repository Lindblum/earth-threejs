"""Makes public/data/sky-names.json: the Sky's Location Markers, from d3-celestial's files (Olaf Frohn, BSD-3-Clause).

    python scripts/make-sky-names.py <folder with stars.6.json, starnames.json, messier.json, dsos.14.json, dsonames.json
                                      from https://github.com/ofrohn/d3-celestial/tree/master/data>

As the other worlds' names files: { features: [[name, declination, right ascension (degrees, J2000), reach, kind, size (degrees)]] }.
`reach`: how prominent it is, and how near it must be to be named, 1 being the sky's middle (src/skyMarkers.js).
"""
import json, os, re, sys

src = sys.argv[1]
load = lambda f: json.load(open(os.path.join(src, f), encoding='utf8'))
KINDS = {'oc': 'cluster', 'gc': 'globular', 's': 'galaxy', 'e': 'galaxy', 'i': 'galaxy', 'g': 'galaxy', 'sd': 'galaxy', 'gg': 'galaxy', 's0': 'galaxy',
         'sfr': 'nebula', 'bn': 'nebula', 'en': 'nebula', 'rn': 'nebula', 'pn': 'planetary', 'snr': 'remnant', 'dn': 'dark', 'pos': 'object'}
MESSIER_KINDS = {'M45': 'cluster', 'M40': 'object', 'M73': 'object', 'M24': 'object'}
DARK = {'Horsehead Nebula', 'Snake Nebula', 'Taurus Dark Cloud Nebula', 'Coalsack Nebula'}

# (well known without a Messier number: the rest, mostly recent nicknames, only show nearer)
FAMOUS = {'Hyades', 'Large Magellanic Cloud', 'Small Magellanic Cloud', 'η Car Nebula', '47 Tuc', 'ω Cen Cluster', 'North America Nebula', 'Coma Star Cluster', 'Southern Pleiades', 'Jewel Box', 'Coathanger',
          'Rosette Nebula', 'Horsehead Nebula', 'California Nebula', 'Helix Nebula', 'Cygnus Loop', "Barnard's Loop", 'h Persei', 'χ Persei', 'Tarantula Nebula', 'Centaurus A', 'Sculptor Galaxy', 'α Persei Cluster'}


def size(dim):
    """'66x60' (arc minutes) -> degrees across, 0 if it isn't given"""
    n = [float(x) for x in re.findall(r'[\d.]+', str(dim or ''))]
    return max(n) / 60 if n else 0


def reach(mag, deg):
    bright = min(1, 1.2 * 10 ** (-(mag - 4) * 0.13)) if mag < 50 else 0
    return max(bright, min(0.5, deg * 0.15), 0.02)


out = []
names = load('starnames.json')
for f in load('stars.6.json')['features']:
    n = names.get(str(f['id']), {}).get('name')
    if n:
        ra, dec = f['geometry']['coordinates']
        out.append([n, dec, ra % 360, min(1, 10 ** (-(f['properties']['mag'] - 1.5) * 0.25)), 'star', 0])
stars = len(out)
known = set()
for f in load('messier.json')['features']:
    p = f['properties']
    ra, dec = f['geometry']['coordinates']
    known.add(p['desig'].replace(' ', ''))
    known.add(p['name'])
    deg = size(p.get('dim'))
    out.append([f"{p['alt'].replace('´', '’')} ({p['name']})" if p.get('alt') else p['name'], dec, ra % 360, reach(float(p['mag']), deg) * (1 if p.get('alt') else 0.6), MESSIER_KINDS.get(p['name'], KINDS.get(p['type'], 'object')), deg])
messier = len(out) - stars
named = load('dsonames.json')
taken = {o[0].split(' (')[0].lower() for o in out}
for f in load('dsos.14.json')['features']:
    n = named.get(str(f['id']), {}).get('name')
    p = f['properties']
    if not n or p['desig'].replace(' ', '') in known or str(f['id']).replace(' ', '') in known or n.lower() in taken or '(' in n:
        continue
    kind = KINDS.get(p['type'], 'object')
    mag, deg = float(p.get('mag') or 999), size(p.get('dim'))
    if kind == 'dark':
        if n not in DARK:
            continue
        mag = 999
    if mag > 9 and deg < 0.5 and n not in DARK:
        continue
    ra, dec = f['geometry']['coordinates']
    taken.add(n.lower())
    out.append([n, dec, ra % 360, max(0.45, reach(mag, deg)) if n in FAMOUS else min(0.2, reach(mag, deg) * 0.35), kind, deg])
out.sort(key=lambda o: -o[3])
rows = [[n, round(d, 3), round(r, 3), round(k, 3), c, round(s, 2)] for n, d, r, k, c, s in out]
with open('public/data/sky-names.json', 'w', encoding='utf8', newline='') as f:
    json.dump({'features': rows}, f, ensure_ascii=False, separators=(',', ':'))
print(stars, 'stars,', messier, 'Messier objects,', len(out) - stars - messier, 'others')
