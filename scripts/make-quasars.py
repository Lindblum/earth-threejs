"""Makes public/data/quasars.bin and quasars.json: Layers -> Quasars in Space (src/quasars.js).

    python scripts/make-quasars.py <folder>

with, in the folder:
  quaia.fits     Quaia (Storey-Fisher et al. 2023, CC BY 4.0), its G < 20 set: quaia_G20.0.fits from https://zenodo.org/records/10403370
  plavin.tsv     the directions of AGN jets on the sky (Plavin et al. 2022): VizieR J/ApJS/260/4, all of it
  homan.tsv      how far jets are tilted from our line of sight (MOJAVE XIX, Homan et al. 2021): VizieR J/ApJ/923/67, all of it
  pushkarev.tsv  their names of both kinds, B1950 and J2000 (MOJAVE XIV): VizieR J/MNRAS/468/4992, all of it

quasars.bin: how many (uint32), then a column each: right ascension (uint16, a turn), declination (int16, a quarter turn either way),
comoving distance (uint16, Mpc over MOST: H0 70, matter 0.3, as cosmic-web.bin's), brightness (uint8: absolute magnitude, about, (-20 - M) * 20).
In random order, so the first so many are a fair sample. Quaia's redshifts are estimates, from Gaia's spectra and WISE's colours: those it's
least sure of (over 0.1 (1 + z)) are left out.

quasars.json: the famous ones, NAMED: [name, ra, dec (degrees, J2000), redshift, light years, kind, other names]; and `axes`, those whose jets' direction
in space is measured: [name, ra, dec, light years, toward (a unit vector, J2000: the way the jet nearer us goes), degrees from our line of sight].
"""
import json, os, sys
import numpy as np

COUNT, MOST, LY, DEG, C = 300000, 10000, 3261564, np.pi / 180, 299792.458
# (where and how far: NED's, December 2026, but the Cloverleaf's redshift, its gas's: 2.558, and those NED's lookup hadn't: from the papers named)
NAMED = [
    ['3C 273', 187.27792, 2.05239, 0.158, 'famous', ['The First Quasar']],
    ['3C 48', 24.42208, 33.15976, 0.369, 'famous', []],
    ['Markarian 231', 194.05931, 56.87368, 0.0422, 'famous', ['The Nearest Quasar', 'Mrk 231']],
    ['TON 618', 187.10402, 31.47712, 2.222, 'famous', ['Tonantzintla 618']],
    ['Twin Quasar', 150.33679, 55.89713, 1.414, 'famous', ['Q0957+561', 'QSO 0957+561']],  # Walsh et al. 1979
    ['Einstein Cross', 340.12604, 3.35861, 1.695, 'famous', ['Q2237+0305']],  # Huchra et al. 1985
    ['Cloverleaf Quasar', 213.94266, 11.49547, 2.558, 'famous', ['H1413+117']],
    ['APM 08279+5255', 127.92371, 52.75487, 3.912, 'famous', []],
    ['SMSS J2157-3602', 329.36762, -36.03754, 4.701, 'famous', []],
    ['QSO J0529-4351', 82.31585, -43.86445, 3.962, 'famous', ['The Brightest Quasar', 'SMSS J0529-4351']],
    ['PDS 456', 262.08246, -14.26550, 0.185, 'famous', []],
    ['S5 0014+81', 4.28531, 81.58559, 3.366, 'famous', []],
    ['3C 279', 194.04653, -5.78931, 0.536, 'famous', []],
    ['3C 454.3', 343.49062, 16.14821, 0.859, 'famous', []],
    ['OJ 287', 133.70365, 20.10851, 0.3056, 'famous', []],
    ['TXS 0506+056', 77.35819, 5.69315, 0.3365, 'famous', ['Neutrino Blazar']],
    ['ULAS J1120+0641', 170.00610, 6.68994, 7.085, 'famous', []],
    ['ULAS J1342+0928', 205.53375, 9.47739, 7.54, 'famous', []],  # Bañados et al. 2018
    ['J0313-1806', 48.43267, -18.11011, 7.642, 'famous', ['The Farthest Quasar']],  # Wang et al. 2021
]
src = sys.argv[1]
rng = np.random.default_rng(1)
at = np.linspace(0, 10, 20001)
pace = 1 / np.sqrt(0.3 * (1 + at) ** 3 + 0.7)
gone = np.concatenate([[0], np.cumsum((pace[1:] + pace[:-1]) / 2 * np.diff(at))]) * C / 70
mpc = lambda z: np.interp(z, at, gone)
light_years = lambda z: float(f'{float(mpc(z)) * LY:.4g}')


def unit(ra, dec):
    return np.stack([np.cos(dec * DEG) * np.cos(ra * DEG), np.cos(dec * DEG) * np.sin(ra * DEG), np.sin(dec * DEG)], -1)


raw = open(os.path.join(src, 'quaia.fits'), 'rb').read()
i = raw.index(b'XTENSION')
head = raw[i:i + (raw[i:].index(b'END     ') // 2880 + 1) * 2880]
rows = int(next(head[k:k + 80] for k in range(0, len(head), 80) if head[k:k + 6] == b'NAXIS2')[10:30])
q = np.frombuffer(raw, np.dtype([('id', '>i8'), ('wise', 'S16'), ('z', '>f8'), ('off', '>f8'), ('ra', '>f8'), ('dec', '>f8'), ('l', '>f8'), ('b', '>f8'), ('g', '>f4'), ('rest', 'S56')]), rows, i + len(head))
sure = q[q['off'] < 0.1 * (1 + q['z'])]
named = unit(np.array([n[1] for n in NAMED]), np.array([n[2] for n in NAMED]))
apart = (unit(sure['ra'], sure['dec']) @ named.T).max(1)
sure = sure[apart < np.cos(3 / 3600 * DEG)]  # (the famous ones are put in from here)
pick = sure[rng.permutation(len(sure))[:COUNT]]
z = pick['z']
far = mpc(z)
bright = pick['g'] - 5 * np.log10(far * (1 + z) * 1e5) + 1.25 * np.log10(1 + z)  # (a quasar's light falls off as its frequency's square root, or so)
print(rows, 'in it,', len(sure), 'sure enough,', len(pick), 'taken; redshifts', np.percentile(z, [1, 50, 99]).round(2), 'billion light years', (np.percentile(far, [0, 1, 50, 99, 100]) * LY / 1e9).round(1), 'magnitudes', np.percentile(bright, [1, 50, 99]).round(1))
with open('public/data/quasars.bin', 'wb') as f:
    f.write(np.uint32(len(pick)).tobytes())
    f.write((np.round(pick['ra'] / 360 * 65536) % 65536).astype('<u2').tobytes())
    f.write(np.round(pick['dec'] / 90 * 32767).astype('<i2').tobytes())
    f.write(np.round(far / MOST * 65535).astype('<u2').tobytes())
    f.write(np.clip(np.round((-20 - bright) * 20), 0, 255).astype('u1').tobytes())


def tables(name):
    """VizieR's tables in a file: [{ column: text }] each"""
    out, columns, body = [], None, False
    for line in open(os.path.join(src, name), encoding='utf8', errors='replace'):
        line = line.rstrip('\n')
        if not line or line.startswith('#'):
            columns, body = None, False
        elif columns is None:
            columns = line.split('\t')
            out.append([])
        elif line.startswith('---'):
            body = True
        elif body:
            out[-1].append(dict(zip(columns, (v.strip() for v in line.split('\t')))))
    return out


directions = next(t for t in tables('plavin.tsv') if t and '_RA' in t[0] and 'PA' in t[0])
directions = {r['Name']: r for r in directions if r['PA'] and r['_RA'] and float(r['e_PA'] or 99) <= 20}
j2000 = {r['BName']: r['JName'] for t in tables('pushkarev.tsv') if t and 'JName' in t[0] for r in t}
found = {}
for t in tables('homan.tsv'):
    for r in t:
        for k, v in r.items():
            if v:
                found.setdefault(r['ID'], {}).setdefault(k, v)
axes = []
if '--columns' in sys.argv:
    print([list(t[0]) for t in tables('homan.tsv') if t], dict(list(found.items())[:1]), list(directions.items())[:1], list(j2000.items())[:2])
for name, r in found.items():
    angle, z, d = r.get('theta'), r.get('z'), directions.get(j2000.get(name, ''))
    if not angle or not z or not d or r.get('Class') not in ('Q', 'B'):  # (quasars and BL Lacs: for the galaxies near us, the tilts come out far wrong)
        continue
    angle, ra, dec, pa = float(angle), float(d['_RA']), float(d['_DE']), float(d['PA']) * DEG
    if not 0 < angle < 90:
        continue
    way = unit(ra, dec)
    east = np.array([-np.sin(ra * DEG), np.cos(ra * DEG), 0])
    across = np.cos(pa) * np.cross(way, east) + np.sin(pa) * east
    toward = -np.cos(angle * DEG) * way + np.sin(angle * DEG) * across
    same = [n[0] for n in NAMED if way @ unit(n[1], n[2]) > np.cos(10 / 3600 * DEG)]
    axes.append([same[0] if same else r.get('Alias') or name, round(ra, 4), round(dec, 4), light_years(float(z)), [round(float(v), 4) for v in toward], round(angle, 1)])
with open('public/data/quasars.json', 'w', encoding='utf8', newline='\n') as f:
    dump = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    f.write('{"named":[\n' + ',\n'.join(dump([n, ra, dec, z, light_years(z), kind, others]) for n, ra, dec, z, kind, others in NAMED) + '\n],"axes":[\n' + ',\n'.join(map(dump, axes)) + '\n]}\n')
print(len(axes), 'axes, degrees from our line of sight:', np.percentile([a[5] for a in axes], [0, 10, 50, 90, 100]) if axes else '', [a[0] for a in axes if a[0] in {n[0] for n in NAMED}])
print({n[0]: round(light_years(n[3]) / 1e9, 2) for n in NAMED})
