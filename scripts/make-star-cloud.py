"""Makes public/data/stars-3d.bin and stars-3d-names.json: Map -> Milky Way Stars at the Sky (src/starCloud.js).

    python scripts/make-star-cloud.py <folder>

with, in the folder:
  hyglike.csv.gz  AT-HYG's HYG-like subset (D. Nash, CC BY-SA 4.0, https://codeberg.org/astronexus/athyg): the stars near us, and the stars' names
  g/*.csv         a random sample of Gaia DR3's giants with Bailer-Jones et al. (2021)'s distances, from ESA's archive
                  (https://gea.esac.esa.int/tap-server/tap/sync), two million of `random_index` a file:
                    SELECT g.ra,g.dec,g.phot_g_mean_mag,g.bp_rp,d.r_med_photogeo FROM gaiadr3.gaia_source AS g JOIN external.gaiaedr3_distance AS d USING (source_id)
                    WHERE g.random_index BETWEEN … AND … AND g.phot_g_mean_mag<17 AND g.phot_g_mean_mag-5*LOG10(d.r_med_photogeo)+5 < 1
  rv/r*.csv       their radial velocities, where Gaia has them: the same WHERE, and AND g.radial_velocity IS NOT NULL, for g.ra,g.dec,g.radial_velocity;
                  rv/rceph.csv, the Cepheids'
  rv/orbits.txt   the globular clusters' (…/globular/orbits_table.txt)
  ceph.csv        Gaia DR3's classical Cepheids (gaiadr3.vari_cepheid joined to gaia_source): their distances worked out here from their pulsing
  gc.txt          H. Baumgardt's globular clusters (https://people.smp.uq.edu.au/HolgerBaumgardt/globular/combined_table.txt)

stars-3d.bin: how many (uint32), then a column each: right ascension (uint16, a turn), declination (int16, a quarter turn either
way), distance (uint16, log2 of light years over MAX_LOG2), brightness from here (uint8, (mag + 2) * 12), colour (uint8, (BP-RP + 0.5) * 42),
speed (int8), away from the Sun: the sign times 12 ln(1 + km/s / 5); -128: not measured.
"""
import csv, glob, gzip, json, math, os, sys
import numpy as np

src = sys.argv[1]
LY = 3.261564  # light years a parsec
MAX_LOG2 = 18
rows, names = [], []
count, measured = {}, {}


speeds = {}
for file in glob.glob(os.path.join(src, 'rv', 'r*.csv')):
    with open(file, encoding='utf8') as f:
        speeds.update({(r['ra'], r['dec']): float(r['radial_velocity']) for r in csv.DictReader(f)})
with open(os.path.join(src, 'rv', 'orbits.txt'), encoding='utf8') as f:
    cluster_speeds = {c[0]: float(c[8]) for c in map(str.split, f) if len(c) > 9 and not c[0].startswith('#')}


def add(kind, ra, dec, pc, mag, colour, speed=None):
    if not (0 < pc * LY < 2 ** MAX_LOG2):
        return
    rows.append((ra % 360, dec, pc * LY, mag, colour, -128 if speed is None else round(math.copysign(12 * math.log1p(abs(speed) / 5), speed))))
    measured[kind] = measured.get(kind, 0) + (speed is not None)
    count[kind] = count.get(kind, 0) + 1


# Naked-eye stars AT-HYG has no distance for (each in a constellation's figure), by Hipparcos number, in parsecs: Beta Phoenicis
# (its pair's orbit: Argyle et al. 2015), Mu Sagittarii (its companions' Gaia parallaxes), Mu Cephei (its neighbours'; disputed, 400 to 1,000)
KNOWN = {'5165': 55.8, '89341': 1520, '107259': 940}

with gzip.open(os.path.join(src, 'hyglike.csv.gz'), 'rt', encoding='utf8') as f:
    for r in csv.DictReader(f):
        known = KNOWN.get(r['hip'])
        d = known or float(r['dist'] or 0)
        if r['proper'] == 'Sol' or not 0 < d < 1e5 or not r['mag']:
            continue
        mag, ra, dec = float(r['mag']), float(r['ra']) * 15, float(r['dec'])
        if mag > 9.5 and d > 25:
            continue
        add('near', ra, dec, d, mag, float(r['ci'] or 0.6) * 1.2, float(r['rv'] or 0) or None)
        if r['proper']:
            names.append([r['proper'], ra, dec, d * LY, mag - 5 * math.log10(d / 10) if known else float(r['absmag']), 'star'])

def magellanic(ra, dec):
    """In a Magellanic Cloud: another galaxy, its stars too far for the distances here (they'd make a spike pointing at it)"""
    def off(r, d):
        a, b, c = map(math.radians, (dec, d, ra - r))
        return math.degrees(math.acos(max(-1, min(1, math.sin(a) * math.sin(b) + math.cos(a) * math.cos(b) * math.cos(c)))))
    return off(80.9, -69.8) < 10 or off(14, -72.8) < 6


for file in sorted(glob.glob(os.path.join(src, 'g', '*.csv'))):
    with open(file, encoding='utf8') as f:
        for r in csv.DictReader(f):
            if float(r['phot_g_mean_mag']) >= 9 and not (float(r['r_med_photogeo']) > 3000 and magellanic(float(r['ra']), float(r['dec']))):  # (the brighter are AT-HYG's)
                add('giants', float(r['ra']), float(r['dec']), float(r['r_med_photogeo']), float(r['phot_g_mean_mag']), float(r['bp_rp'] or 1.5), speeds.get((r['ra'], r['dec'])))

# Cepheids: the period-luminosity relation in Gaia's reddening-free magnitude (Ripepi et al. 2022), overtones' periods made fundamental
clouds = []
with open(os.path.join(src, 'ceph.csv'), encoding='utf8') as f:
    for r in csv.DictReader(f):
        period = float(r['pf'] or 0) or float(r['p1_o'] or 0) * 10 ** 0.127
        if not period or not r['int_average_bp'] or not r['int_average_rp']:
            continue
        g, colour = float(r['int_average_g']), float(r['int_average_bp']) - float(r['int_average_rp'])
        pc = 10 ** ((g - 1.9 * colour + 5.988 + 3.176 * (math.log10(period) - 1) + 5) / 5)
        ra, dec = float(r['ra']), float(r['dec'])
        if 60 < ra < 100 and -76 < dec < -62:
            clouds.append(pc)  # (the Large Magellanic Cloud's: a check, about 49,600 parsecs)
        elif pc < 30000 and not (dec < -68 and (ra < 40 or ra > 340)):
            add('Cepheids', ra, dec, pc, g, colour, speeds.get((r['ra'], r['dec'])))
print('Cepheids of the Large Magellanic Cloud, median distance', round(float(np.median(clouds))), 'pc (measured otherwise: 49,590; 10% further here, as its stars have fewer metals)')

CALLED = {'NGC 104': '47 Tucanae', 'NGC 5139': 'Omega Centauri', 'NGC 6205': 'M13', 'NGC 7078': 'M15', 'NGC 5272': 'M3', 'NGC 5904': 'M5', 'NGC 6121': 'M4', 'NGC 6656': 'M22', 'NGC 7089': 'M2', 'NGC 6341': 'M92',
          'NGC 5024': 'M53', 'NGC 1904': 'M79', 'NGC 6715': 'M54', 'NGC 7099': 'M30', 'NGC 6779': 'M56', 'NGC 6838': 'M71', 'NGC 6809': 'M55', 'NGC 6266': 'M62', 'NGC 4590': 'M68', 'NGC 6864': 'M75'}
with open(os.path.join(src, 'gc.txt'), encoding='utf8') as f:
    for line in f:
        c = line.split()
        if line.startswith('#') or len(c) < 12:
            continue
        n, ra, dec, pc, v = c[0].replace('_', ' '), float(c[1]), float(c[2]), float(c[3]) * 1000, float(c[11])
        add('clusters', ra, dec, pc, v, 1.1, cluster_speeds.get(c[0]))
        if pc * LY < 180000:
            names.append([CALLED.get(n, n), ra, dec, pc * LY, v - 5 * math.log10(pc / 10), 'cluster'])
names.append(['Galactic Centre', 266.4168, -29.0078, 26670, -20, 'centre'])

a = np.array(rows)
with open('public/data/stars-3d.bin', 'wb') as f:
    f.write(np.uint32(len(a)).tobytes())
    f.write(np.round(a[:, 0] / 360 * 65536).astype(np.uint32).astype('<u2').tobytes())
    f.write(np.round(a[:, 1] / 90 * 32767).astype('<i2').tobytes())
    f.write(np.round(np.clip(np.log2(np.maximum(a[:, 2], 1)) / MAX_LOG2, 0, 1) * 65535).astype('<u2').tobytes())
    f.write(np.clip(np.round((a[:, 3] + 2) * 12), 0, 255).astype(np.uint8).tobytes())
    f.write(np.clip(np.round((a[:, 4] + 0.5) * 42), 0, 255).astype(np.uint8).tobytes())
    f.write(a[:, 5].astype('i1').tobytes())
names.sort(key=lambda n: n[4])
with open('public/data/stars-3d-names.json', 'w', encoding='utf8', newline='') as f:
    json.dump({'names': [[n, round(r, 3), round(d, 3), round(ly, 2), round(m, 2), k] for n, r, d, ly, m, k in names]}, f, ensure_ascii=False, separators=(',', ':'))
print(count, 'speeds measured:', measured, len(names), 'names,', os.path.getsize('public/data/stars-3d.bin'), 'bytes')
