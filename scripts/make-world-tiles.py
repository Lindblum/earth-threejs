"""Worlds' tiles kept here (public/data), equirectangular, 2 x 1 at zoom 0, from their sources (downloaded once, by hand):

    python scripts/make-world-tiles.py vesta   vesta.tif public/data/dem/vesta
    python scripts/make-world-tiles.py jupiter jup.tif   public/data/worlds/jupiter
    python scripts/make-world-tiles.py saturn  sat.fits  public/data/worlds/saturn

(Then scripts/compress-tiles.py, which makes the .webp files the app loads.)
vesta: heights, the USGS's Vesta_Dawn_HAMO_DTM_DLR_Global_48ppd.tif (radii, m). NASA Trek's tiles of the same aren't used:
their zooms 0 and 1 miss the ground south of the equator, their pixels at longitude 180 are mixed with black (cliffs 58 km
deep), and their 8 bits make steps of 319 m. Ours: 16 bits (red x 256 + green, STEP m each, from LOW), and each tile's 256
samples run from its one edge to its other, both included, so neighbours, and one zoom and the next, meet at the same height.
jupiter: Cassini's PIA07782 (planetocentric; NASA/JPL/Space Science Institute). Its clouds drift: December 2000's longitudes.
saturn: Cassini ISS's RGB global map (PDS co_iss_global-maps, August 2011), the bands the rings hid filled from beside them.
"""
import os
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
what, src, out = sys.argv[1:4]
LOW, STEP = 211000, 5  # (sources.js WORLD_TILES.vesta: the same)


def save(img, z, y, x, ext, **kw):
    os.makedirs(f'{out}/{z}/{y}', exist_ok=True)
    img.save(f'{out}/{z}/{y}/{x}.{ext}', **kw)


def vesta():
    im = Image.open(src)
    W, H = im.size
    a = np.asarray(np.memmap(src, dtype='<f4', mode='r', offset=im.tag_v2[273][0], shape=(H, W))).astype('f8')
    # sums from the corner: any box's mean at once (wrapped round in longitude, held at the poles)
    north, south = a[0].mean(), a[-1].mean()
    pad = 80
    a = np.pad(np.pad(a, ((0, 0), (pad, pad)), 'wrap'), ((pad, pad), (0, 0)), 'edge')
    total = np.zeros((a.shape[0] + 1, a.shape[1] + 1))
    total[1:, 1:] = a.cumsum(0).cumsum(1)

    def tile(k):
        z, y, x = k
        n = 2 ** z
        f = np.arange(256) / 255
        cx, cy = (x + f) / (2 * n) * W + pad, (y + f) / n * H + pad  # (where each sample is, in pixels)
        half = max(1, round(W / (2 * n) / 255 / 4))  # (averaged over half the way between samples)
        x0, y0 = np.rint(cx).astype(int), np.rint(cy).astype(int)
        s = total[np.ix_(y0 + half, x0 + half)] - total[np.ix_(y0 - half, x0 + half)] - total[np.ix_(y0 + half, x0 - half)] + total[np.ix_(y0 - half, x0 - half)]
        v = np.rint((s / (2 * half) ** 2 - LOW) / STEP).astype(int)
        if y == 0:
            v[0] = round((north - LOW) / STEP)
        if y == n - 1:
            v[-1] = round((south - LOW) / STEP)
        rgb = np.stack([v >> 8, v & 255, v * 0], -1).astype('uint8')
        save(Image.fromarray(rgb), z, y, x, 'png', optimize=True)

    keys = [(z, y, x) for z in range(4) for y in range(2 ** z) for x in range(2 ** (z + 1))]
    list(ThreadPoolExecutor(6).map(tile, keys))


def picture(img, zooms):
    for z in range(zooms + 1):
        n = 2 ** z
        whole = img.resize((512 * n, 256 * n), Image.LANCZOS)
        for y in range(n):
            for x in range(2 * n):
                save(whole.crop((x * 256, y * 256, x * 256 + 256, y * 256 + 256)), z, y, x, 'jpg', quality=88)


if what == 'vesta':
    vesta()
elif what == 'jupiter':
    picture(Image.open(src).convert('RGB').crop((0, 0, 3600, 1800)), 3)
elif what == 'saturn':
    a = np.fromfile(src, dtype='>f4', offset=2880, count=3601 * 1801 * 3).reshape(3, 1801, 3601).transpose(1, 2, 0).astype('f8')[:, :3600]
    # (rows from the north, columns from west longitude 360: turned to start at 180)
    # (its two end columns are dim: a dark line where they meet, at longitude 0; taken from those beside them)
    ends = np.arange(-3, 3)
    k = ((ends + 4) / 7)[None, :, None]
    a[:, ends] = a[:, [-4]] * (1 - k) + a[:, [3]] * k
    a = np.roll(a, 1800, 1)
    rows = np.arange(1801)
    good = a[:, :, 1].mean(1) > 60
    good &= np.convolve(~good, np.ones(9), 'same') == 0  # (their edges are dim)
    filled = a.copy()
    near = rows[good]
    for i in rows[~good]:
        above, below = near[near < i], near[near > i]
        p, q = (above[-1] if len(above) else below[0]), (below[0] if len(below) else above[-1])
        k = 0 if p == q else (i - p) / (q - p)
        # (each row's mean colour: no streaks of its clouds drawn across the gap)
        filled[i] = a[p].mean(0) * (1 - k) + a[q].mean(0) * k
    picture(Image.fromarray(np.clip(filled, 0, 255).astype('uint8')[:1800]), 3)
