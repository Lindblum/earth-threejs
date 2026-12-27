"""Makes public/data/cosmic-web.bin and cosmic-web-more.bin: Layers -> Galaxies at the Sky, far out (src/cosmicWeb.js).

    python scripts/make-cosmic-web.py <NEDLVS_20261216.fits>

The file: NED's Local Volume Sample (NASA/IPAC, public domain; Cook et al. 2023, doi 10.26132/NED8), 1.2 GB, from https://ned.ipac.caltech.edu/NED::LVS/.
  - Galaxies whose redshift was measured from a spectrum, to z 0.2 (not those guessed from their colours: too rough). Each put at its comoving distance
    (H0 70, matter 0.3), its redshift taken as the microwave background sees it; nearer than 25 Mpc, at its measured distance, where there's a good one.
  - Those bright enough to have been surveyed over the whole sky; then, up to COUNT, a random share of the bright ones from the deeper surveys.
  - Clusters, found by who's near whom, are stretched toward us by their galaxies' own speeds: pulled back to about as deep as they're wide.
    Virgo's put at its measured distance (16.5 Mpc: it falls toward us, or we toward it).
  - Not those in galaxies-near.json already.
  - `light`: how crowded it is round each, next to how crowded it is further about: what they're drawn as bright as, for the web to show.

cosmic-web.bin: how many (uint32), then a column each: right ascension (uint16, a turn), declination (int16, a quarter turn either way),
distance (uint16, Mpc over MOST), light (uint8: its lowest 7 bits, (log(light / 0.03) / log(100)) * 127; the top one: an old, red galaxy).
then speed (int8), away from the Sun as its light's redshift gives it (c z, not pulled back): the sign times 12 ln(1 + km/s / 5).
In random order, so the first so many are a fair sample.

cosmic-web-more.bin: the same, of all the rest with a measured redshift, for close up. Those in one of the clusters are pulled back with it;
their `light` goes by how the first file's crowd round them, so the two match.
"""
import json, re, sys
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

COUNT, MOST, DEG, C = 300000, 1000, np.pi / 180, 299792.458
rng = np.random.default_rng(1)

# the FITS table, its columns by name
f = open(sys.argv[1], 'rb')
head = f.read(2880 * 11).decode('ascii', 'replace')
cards = [head[i:i + 80] for i in range(0, len(head), 80)]
start = next(i for i, c in enumerate(cards) if c.startswith('XTENSION'))
end = next(i for i, c in enumerate(cards) if i > start and c.startswith('END '))
key = {c[:8].strip(): c[10:].split('/')[0].strip().strip("'").strip() for c in cards[start:end] if c[8:10] == '= '}
kind = {'D': '>f8', 'E': '>f4', 'L': 'S1'}
columns = []
for i in range(1, int(key['TFIELDS']) + 1):
    m = re.match(r'(\d*)([A-Z])', key[f'TFORM{i}'])
    columns.append((key[f'TTYPE{i}'], f'S{m[1]}' if m[2] == 'A' else kind[m[2]]))
table = np.memmap(sys.argv[1], np.dtype(columns), 'r', ((end + 1) * 80 + 2879) // 2880 * 2880, (int(key['NAXIS2']),))
c = {k: np.array(table[k]) for k in ('objname', 'ra', 'dec', 'objtype', 'z', 'z_tech', 'z_qual', 'ziDist', 'ziDist_indicator', 'm_Ks', 'A_Ks_MWext', 'm_W1', 'A_W1_MWext', 'ET_flag')}
ok = (c['z_tech'] == b'SPEC') & (c['objtype'] == b'G') & (c['z_qual'] != b'T') & (c['z'] < 0.2)
c = {k: v[ok].astype(float) if v.dtype.kind == 'f' else v[ok] for k, v in c.items()}


def unit(ra, dec):
    return np.stack([np.cos(dec * DEG) * np.cos(ra * DEG), np.cos(dec * DEG) * np.sin(ra * DEG), np.sin(dec * DEG)], -1)


u = unit(c['ra'], c['dec'])
z = (1 + c['z']) * (1 + 369.82 / C * (u @ unit(167.94, -6.944))) - 1
at = np.linspace(0, 0.21, 4000)
pace = 1 / np.sqrt(0.3 * (1 + at) ** 3 + 0.7)
r = np.interp(z, at, np.concatenate([[0], np.cumsum((pace[1:] + pace[:-1]) / 2 * np.diff(at))]) * C / 70)
speed = c['z'] * C # (km/s, as seen from the Sun)
known = np.isfinite(c['ziDist']) & (c['ziDist'] < 25) & (c['ziDist_indicator'] == b'P')
r[known] = c['ziDist'][known]
ks, w1 = c['m_Ks'] - np.nan_to_num(c['A_Ks_MWext']), c['m_W1'] - np.nan_to_num(c['A_W1_MWext']) + 0.3
seen = np.where(np.isfinite(ks), ks, np.where(np.isfinite(w1), w1, 16))
bright = seen - 5 * np.log10(np.maximum(r * (1 + z), 0.5) * 1e5)
near = np.array([row[1:3] for row in json.load(open('public/data/galaxies-near.json', encoding='utf8'))['galaxies']])
apart = cKDTree(unit(near[:, 0], near[:, 1])).query(u)[0]
good = (r > 3.5) & (bright > -27.5) & ~((apart < 1.5 / 60 * DEG) & (r < 25))
even = good & (seen < 12.6)
rest = good & ~even & (bright < -21.5)
share = np.clip((-21.5 - bright) / 2.5, 0.12, 1)
share *= (COUNT - even.sum()) / share[rest].sum()
s = np.where(even | (rest & (rng.random(len(share)) < share)))[0]
left = good.copy()
left[s] = False
more_u, more_r, more_red, more_speed = u[left], r[left], c['ET_flag'][left] == b'T', speed[left]
u, r, bright, red, name, speed = u[s], r[s], bright[s], c['ET_flag'][s] == b'T', c['objname'][s], speed[s]
print(good.sum(), 'to choose from;', even.sum(), 'over the whole sky;', len(s), 'in all')

# clusters: friends of friends, reaching further along the line of sight
a, b = [], []
for shell in np.arange(0, 900, 30.0):
    i = np.where((r >= shell - 12) & (r < shell + 42))[0]
    if len(i) < 2:
        continue
    reach = min(1.6, 0.45 + (shell + 15) / 400)
    pairs = cKDTree(np.column_stack([u[i] * (shell + 15), r[i] * reach / 9])).query_pairs(reach, output_type='ndarray')
    a.append(i[pairs[:, 0]])
    b.append(i[pairs[:, 1]])
a, b = np.concatenate(a), np.concatenate(b)
group = connected_components(coo_matrix((np.ones(len(a)), (a, b)), (len(r), len(r))), False)[1]
measured = r.copy()
pulls = {} # (group: how its galaxies were moved)
order, size = np.argsort(group, kind='stable'), np.bincount(group)
ends = np.cumsum(size)
found = []
for k in np.where(size >= 5)[0]:
    i = order[ends[k] - size[k]:ends[k]]
    mid = np.median(r[i])
    way = u[i].mean(0)
    way /= np.linalg.norm(way)
    wide = np.sqrt(((u[i] - way) ** 2).sum(1).mean() / 2) * mid
    deep = 1.4826 * np.median(abs(r[i] - mid)) or 1e-3
    virgo = way @ unit(187.7, 12.4) > np.cos(5 * DEG) and mid < 30
    to = 16.5 if virgo else mid
    if deep > wide or virgo:
        pulls[k] = (mid, min(1, wide / deep), wide, to)
        r[i] = to + np.clip((r[i] - mid) * min(1, wide / deep), -3 * wide, 3 * wide) * to / mid
    found.append((int(size[k]), round(float(to), 1), name[i[np.argmin(bright[i])]].decode().strip()))
print(len(found), 'clusters and groups, the biggest (galaxies, Mpc, brightest):', sorted(found, reverse=True)[:9])

# the rest: each in a cluster if it's as near one of its galaxies as they are to each other
moved = more_r.copy()
for shell in np.arange(0, 900, 30.0):
    i = np.where((measured >= shell - 12) & (measured < shell + 42))[0]
    j = np.where((more_r >= shell) & (more_r < shell + 30))[0]
    if not len(i) or not len(j):
        continue
    reach = min(1.6, 0.45 + (shell + 15) / 400)
    how = lambda way, far: np.column_stack([way * (shell + 15), far * reach / 9])
    d, n = cKDTree(how(u[i], measured[i])).query(how(more_u[j], more_r[j]), distance_upper_bound=reach)
    for m, near_to in zip(j[np.isfinite(d)], i[n[np.isfinite(d)]]):
        if group[near_to] in pulls:
            mid, squeeze, wide, to = pulls[group[near_to]]
            moved[m] = to + np.clip((more_r[m] - mid) * squeeze, -3 * wide, 3 * wide) * to / mid
more_r = moved

p = u * r[:, None]
tree = cKDTree(p)


def light_at(p):
    out = []
    for part in np.array_split(p, len(p) // 100000 + 1):
        close, far = (tree.query(part, k=[k], workers=6)[0][:, -1] for k in (9, 220))
        crowded = np.nan_to_num((9 / close ** 3) / (220 / far ** 3), posinf=1e3)
        out.append(np.clip((crowded / 3) ** 0.9, 0.03, 3))
    return np.concatenate(out)



def write(path, u, r, light, red, speed):
    mix = rng.permutation(len(r))
    u, r, light, red, speed = u[mix], r[mix], light[mix], red[mix], speed[mix]
    ra, dec = np.arctan2(u[:, 1], u[:, 0]) % (2 * np.pi), np.arcsin(u[:, 2])
    with open(path, 'wb') as out:
        out.write(np.uint32(len(r)).tobytes())
        out.write((np.round(ra / (2 * np.pi) * 65536) % 65536).astype('<u2').tobytes())
        out.write(np.round(dec / (np.pi / 2) * 32767).astype('<i2').tobytes())
        out.write(np.round(r / MOST * 65535).astype('<u2').tobytes())
        out.write((np.round(np.log(light / 0.03) / np.log(100) * 127).astype('u1') | (red.astype('u1') << 7)).tobytes())
        out.write(np.round(np.sign(speed) * 12 * np.log1p(abs(speed) / 5)).astype('i1').tobytes())
        print(path, len(r), 'galaxies,', out.tell(), 'bytes; furthest', round(float(r.max())), 'Mpc')


write('public/data/cosmic-web.bin', u, r, light_at(p), red, speed)
write('public/data/cosmic-web-more.bin', more_u, more_r, light_at(more_u * more_r[:, None]), more_red, more_speed)
