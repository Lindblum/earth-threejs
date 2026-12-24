"""The planets' rings as public/data/rings/*.png, from their sources (downloaded once, by hand, into a folder):

    python scripts/make-rings.py <folder> public/data/rings

Saturn: colour, lit.tif (PIA11142, the lit side) and unlit.tif (PIA08389, the unlit side), Cassini natural-colour sweeps,
about 6 km a pixel (NASA/JPL/Space Science Institute); optical depth, uv_*.tab, Cassini UVIS stellar occultations of
beta Centauri at 1 km (PDS COUVIS_8001). The pictures' columns are placed in radius by matching them to the occultations.
Uranus: rss/*.TAB, Voyager 2 radio occultations at 0.5 km (PDS VG_2803), its broad dust from the PDS's table.
Neptune and Jupiter: the PDS Ring-Moon Systems Node's tables of their rings (no profile covers them whole).

Each profile: a sample every `step` km from `inner`, folded into rows of 4096 (src/rings.js has the same numbers):
<planet>-lit.png, saturn-unlit.png (sRGB), <planet>-through.png (grey: exp(-normal optical depth)).
"""
import glob
import sys

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
SRC, OUT = sys.argv[1], sys.argv[2]
ROW = 4096


def fold(a, name):
    n = len(a)
    rows = -(-n // ROW)
    full = np.zeros((rows * ROW,) + a.shape[1:], 'uint8')
    full[:n] = a
    full[n:] = a[-1]
    Image.fromarray(full.reshape((rows, ROW) + a.shape[1:])).save(f'{OUT}/{name}.png', optimize=True)
    print(name, n, 'samples', rows, 'rows')


def srgb(v):
    v = np.clip(v, 0, 1)
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - 0.055)


def linear(v):
    v = v / 255.0
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def smooth(a, n):
    k = np.ones(n) / n
    return np.convolve(np.pad(a, (n // 2, n - 1 - n // 2), 'edge'), k, 'valid')


# ---- Saturn
IN, END = 66900, 140700
R = np.arange(IN, END + 1)
taus = []
for f in sorted(glob.glob(f'{SRC}/uv_*.tab')):
    try:
        t = np.loadtxt(f, delimiter=',', usecols=(0, 4), max_rows=95000)
    except ValueError:
        continue
    r, v = t[:, 0], t[:, 1]
    taus.append(np.interp(R, r, v, left=np.nan, right=np.nan))
tau = np.nanmedian(taus, axis=0)
print('occultations', len(taus))
tau[~np.isfinite(tau)] = 0
tau[tau < 0.006] = 0  # (the noise in the gaps)
tau[R < 74490] = 0  # (the D ring: 1e-5 to 1e-3, too thin for them)

# where the pictures' columns are: first by three gaps seen in both, then matched piece by piece


def bright(name, row, half):
    a = np.asarray(Image.open(f'{SRC}/{name}.tif').convert('RGB'))
    return linear(a[row - half:row + half + 1].astype(float)).mean(0)  # (the ansa's rows: a column is one radius there)


def place(pic, anchors, sign):
    """Radius (km) of each column of `pic`: a cubic through `anchors` [(column, km)], then nudged where it matches the occultations."""
    col = np.arange(len(pic))
    g = pic.sum(1)
    fit = np.polynomial.Polynomial.fit([c for c, _ in anchors], [k for _, k in anchors], 2)
    model = np.clip(tau, 0, 9) ** 0.3 if sign > 0 else tau * np.exp(-tau / 0.6)
    model = smooth(model, 6)
    for win, reach, deg, sure in ((600, 800, 3, 0.55), (600, 160, 5, 0.5), (400, 60, 7, 0.5)):
        pts = []
        for c in range(win // 2, len(pic) - win // 2, win // 3):
            cs = np.arange(c - win // 2, c + win // 2)
            km = fit(cs)
            if km[0] < 74000 or km[-1] > 138500:
                continue
            a = g[cs] - smooth(g[cs], 101)
            a = (a - a.mean()) / (a.std() or 1)
            best = (0, 0)
            for s in range(-reach, reach + 1, 4 if reach > 100 else 1):
                b = np.interp(km + s, R, model)
                b = b - smooth(b, 101)
                q = ((b - b.mean()) * a).mean() / (b.std() or 1)
                if q > best[0]:
                    best = (q, s)
            if best[0] > sure and abs(best[1]) < reach:
                pts.append((c, fit(c) + best[1], best[0]))
        p = np.array(pts)
        keep = np.ones(len(p), bool)
        for _ in range(6):  # (the strays let go)
            fit = np.polynomial.Polynomial.fit(p[keep, 0], p[keep, 1], deg, w=p[keep, 2] ** 2)
            off = np.abs(fit(p[:, 0]) - p[:, 1])
            keep = off < max(6, 3 * np.median(off[keep]))
        print('  matched', len(pts), 'pieces, kept %d, off by (median, km) %.1f' % (keep.sum(), np.median(off[keep])), 'from %.0f to %.0f km' % (p[keep, 1].min(), p[keep, 1].max()))
    lo, hi = p[keep, 0].min(), p[keep, 0].max()
    slope = fit.deriv()
    # (past the last pieces matched: straight on, outward through the Keeler gap: the darkest columns near where it should be)
    k = np.where(np.abs(fit(hi) + slope(hi) * (col - hi) - 136450) < 110)[0]
    keeler = k[int(np.argmin(np.convolve(g[k], np.ones(5), 'same')[3:-3])) + 3]
    print('  Keeler gap at column', keeler, 'was %.0f km' % (fit(hi) + slope(hi) * (keeler - hi)))
    return np.where(col < lo, fit(lo) + slope(lo) * (col - lo), np.where(col > hi, fit(hi) + (136505 - fit(hi)) / (keeler - hi) * (col - hi), fit(col)))


def gap(g, a, b, n):
    """The middle of the darkest `n` columns between a and b."""
    return a + n // 2 + int(np.argmin(np.convolve(g[a:b], np.ones(n), 'valid')))


out = {}
for name, row in (('lit', 745), ('unlit', 520)):
    pic = bright(name, row, 5)
    g = pic.sum(1)
    w = len(g) / 1600
    seen = {'lit': [(212, 226, 77790), (430, 441, 87410), (1380, 1396, 133584)], 'unlit': [(130, 140, 77790), (347, 354, 87410), (1380, 1396, 133584)]}[name]
    anchors = [(gap(g, int(a * w), int(b * w), 16 if km < 90000 else 40), km) for a, b, km in seen]
    print(name, anchors)
    km = place(pic, anchors, 1 if name == 'lit' else -1)
    for e, (a, b) in {'Encke': (133300, 133900), 'Keeler': (136400, 136600), 'Cassini inner': (117500, 118000)}.items():
        i = np.where((km > a) & (km < b))[0]
        if not len(i):
            continue
        d = i[g[i] < (g[i].min() + g[i].max()) / 2]
        print('  ', e, 'dark from %.0f to %.0f km' % (km[d[0]], km[d[-1]]))
    v = np.stack([np.interp(R, km, pic[:, k], left=0, right=0) for k in range(3)], 1)
    out[name] = v
    f = (R > 139000)
    print('   F ring at', R[f][np.argmax(v[f].sum(1))], 'columns', km[0], km[-1])
# (the background's own faint light taken off; nothing in the empty gaps)
for name, v in out.items():
    floor = np.median(v[(R > 137300) & (R < 138800)], axis=0)
    out[name] = np.clip(v - floor, 0, None)
fold(np.rint(srgb(out['lit']) * 255).astype('uint8'), 'saturn-lit')
fold(np.rint(srgb(out['unlit']) * 255).astype('uint8'), 'saturn-unlit')
fold(np.rint(np.exp(-tau) * 255).astype('uint8'), 'saturn-through')


# ---- the others: `light` (0–1, how bright they show; grey) and optical depth
def write(name, r, t, light):
    fold(np.rint(srgb(light) * 255).astype('uint8'), f'{name}-lit')
    fold(np.rint(np.exp(-t) * 255).astype('uint8'), f'{name}-through')


# Uranus: each ring at its mean radius (middle, width, km), its profile the radio occultation's, stretched to the mean width
r = np.arange(37000, 51500, 0.5)
t = np.zeros(len(r))
for mid, width, depth in ((39600, 3500, 0.0045), (38440, 23200, 0.0008), (43027, 3353, 0.002), (44879, 312, 0.002), (47201, 40, 0.02), (48289, 15, 0.03), (49936, 3.1, 0.15), (50024, 2.3, 0.1)):
    t += depth * np.clip((width / 2 - np.abs(r - mid)) / (width * 0.1) + 0.5, 0, 1)
for key, mid, width in (('6', 41838, 1.53), ('5', 42234, 2.28), ('4', 42571, 2.33), ('A', 44718, 8.46), ('B', 45661, 9.49), ('N', 47176, 1.6), ('G', 47627, 2.15), ('D', 48300, 4.6), ('E', 51149, 58.1)):
    p = np.loadtxt(f'{SRC}/rss/RU4P2X{key}E.TAB', delimiter=',')
    x, v = p[:, 0], np.where(p[:, 1] < 0.15, 0, p[:, 1])
    middle = (x * v).sum() / v.sum()
    wide = (v > 0).sum() * 0.25
    s = width / wide
    ring = np.interp((r - mid) / s + middle, x, v, left=0, right=0)
    t += ring
    print('uranus', key, 'peak %.2f' % ring.max(), 'width %.1f' % ((ring > 0).sum() * 0.5))
write('uranus', r, t, 1 - np.exp(-t * 2))

# Neptune: (middle, width, optical depth); Adams without its arcs (src/rings.js draws them, along it)
r = np.arange(40500, 63500, 1.0)
t = np.zeros(len(r))
for mid, width, depth in ((42000, 2000, 1e-4), (53200, 100, 0.003), (55200, 4000, 1e-4), (57200, 100, 3e-4), (61953, 50, 1e-4), (62933, 15, 0.003)):
    t += depth * np.exp(-0.5 * ((r - mid) / (width / 2.355)) ** 2) if width <= 100 else depth * np.clip((width / 2 - np.abs(r - mid)) / 200 + 0.5, 0, 1)
write('neptune', r, t, np.clip(t / 0.003, 0, 1))

# Jupiter: (inner, outer, optical depth), the halo thickening outward, the gossamer rings thinning
r = np.arange(92000, 226000, 16.0)
t = np.zeros(len(r))
on = lambda a, b, soft: np.clip((r - a) / soft + 0.5, 0, 1) * np.clip((b - r) / soft + 0.5, 0, 1)
t += 1e-6 * on(100000, 122400, 400) * np.clip((r - 98000) / 24400, 0, 1) ** 2
t += 6e-6 * on(122400, 129100, 400) * (1 - 0.35 * np.exp(-(((r - 127980) / 250) ** 2)))  # (Metis's notch)
t += 5e-7 * on(122400, 181350, 800)
t += 1e-7 * on(122400, 221900, 1500)
write('jupiter', r, t, np.clip(t / 7e-6, 0, 1))
