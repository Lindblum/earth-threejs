"""Makes public/data/sky-names.json and sky-ngc.json: the Sky's Location Markers, from d3-celestial's files (Olaf Frohn, BSD-3-Clause)
and OpenNGC (Mattia Verga, CC-BY-SA-4.0).

    python scripts/make-sky-names.py <folder with stars.6.json, starnames.json, messier.json, dsos.14.json, dsonames.json
                                      from https://github.com/ofrohn/d3-celestial/tree/master/data,
                                      and NGC.csv from https://github.com/mattiaverga/OpenNGC/tree/master/database_files>

As the other worlds' names files: { features: [[name, declination, right ascension (degrees, J2000), reach, kind, size (degrees), its other names, if any]] }.
sky-ngc.json: the rest of the New General Catalogue, loaded only once you're near enough to the stars for the first of them.
`reach`: how prominent it is, and how near it must be to be named, 1 being the sky's middle (src/skyMarkers.js).
"""
import csv, json, os, re, sys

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


# OpenNGC: 'NGC 6405' -> its row, and each object's other names (its duplicate numbers, its common names)
TYPES = {'G': 'galaxy', 'GPair': 'galaxies', 'GTrpl': 'galaxies', 'GGroup': 'galaxies', 'OCl': 'cluster', 'GCl': 'globular', 'Cl+N': 'nebula', 'HII': 'nebula', 'EmN': 'nebula', 'Neb': 'nebula', 'RfN': 'nebula',
         'PN': 'planetary', 'SNR': 'remnant', '*': 'star', '**': 'object', '*Ass': 'object', 'Other': 'other'}
short = lambda n: re.sub(r'^NGC0*', 'NGC ', n)
ngc, dups, by_pgc, by_m = {}, {}, {}, {}
with open(os.path.join(src, 'NGC.csv'), encoding='utf8') as f:
    for r in csv.DictReader(f, delimiter=';'):
        if not r['Name'].startswith('NGC') or ' ' in r['Name']:  # (' NED01': a part of one)
            continue
        if r['Type'] == 'Dup':
            for t in re.findall(r'\d+[A-Z]?', r['NGC']):
                dups.setdefault(short('NGC' + t), []).append(short(r['Name']))
        elif r['Type'] in TYPES:
            ngc[short(r['Name'])] = r
            if r['M']:
                by_m[f"M{int(r['M'])}"] = short(r['Name'])
            for p in re.findall(r'PGC 0*(\d+)', r['Identifiers']):
                by_pgc[p] = short(r['Name'])
placed = set()  # the NGC numbers of those named already


def others(name, desig):
    """`name`'s other names: its NGC numbers and common names"""
    m = re.match(r'PGC 0*(\d+)', desig)
    n = by_pgc.get(m[1], desig) if m else desig
    n = re.sub(r'^NGC\s*0*', 'NGC ', n)
    if n not in ngc:
        return []
    placed.add(n)
    return [a for a in [n, *dups.get(n, []), *common(ngc[n])] if a.lower() != name.lower() and a.lower() not in name.lower()]


def common(r):
    return [c[4:] if c.startswith('the ') else c for c in (c.strip() for c in r['Common names'].split(',')) if c]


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
    out.append([f"{p['alt'].replace('´', '’')} ({p['name']})" if p.get('alt') else p['name'], dec, ra % 360, reach(float(p['mag']), deg) * (1 if p.get('alt') else 0.6), MESSIER_KINDS.get(p['name'], KINDS.get(p['type'], 'object')), deg, others(p.get('alt') or p['name'], by_m.get(p['name'], p['desig']))])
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
    out.append([n, dec, ra % 360, max(0.45, reach(mag, deg)) if n in FAMOUS else min(0.2, reach(mag, deg) * 0.35), kind, deg, others(n, str(f['id']))])
out.sort(key=lambda o: -o[3])


def write(file, rows):
    rows = [[n, round(d, 3), round(r, 3), round(k, 3), c, round(s, 2), *([o[0]] if o and o[0] else [])] for n, d, r, k, c, s, *o in rows]
    with open(f'public/data/{file}', 'w', encoding='utf8', newline='') as f:
        json.dump({'features': rows}, f, ensure_ascii=False, separators=(',', ':'))


write('sky-names.json', out)

rest = []
for n, r in ngc.items():
    if n in placed:
        continue
    h, m, s = map(float, r['RA'].split(':'))
    d, dm, ds = r['Dec'].split(':')
    dec = (float(d[1:]) + float(dm) / 60 + float(ds) / 3600) * (-1 if d[0] == '-' else 1)
    mag = float(r['V-Mag'] or 0) or (float(r['B-Mag']) - 0.7 if r['B-Mag'] else 999)
    deg = float(r['MajAx'] or 0) / 60
    called = common(r)
    near = 0.02 if r['Type'] in ('*', '**', 'Other') else min(0.35, max(0.02, reach(mag, deg) * 0.6))
    rest.append([f'{called[0]} ({n})' if called else n, dec, (h + m / 60 + s / 3600) * 15, near, TYPES[r['Type']], deg, [*dups.get(n, []), *called[1:]]])
rest.sort(key=lambda o: -o[3])
write('sky-ngc.json', rest)
print(len(placed), 'of the NGC among them,', len(rest), 'more')
print(stars, 'stars,', messier, 'Messier objects,', len(out) - stars - messier, 'others')
