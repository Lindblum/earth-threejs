"""Pluto's and Charon's tiles (public/data/worlds, public/data/dem), from New Horizons' maps of them (downloaded once, by hand):

    python scripts/make-pluto-tiles.py pluto picture mosaic.tif redblue.f4 public/data/worlds/pluto
    python scripts/make-pluto-tiles.py pluto heights dem.tif mosaic.tif public/data/dem/pluto
    (and the same for charon)

mosaic.tif, dem.tif: the USGS's Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif and ..._DEM_300m_Jul2017_16bit.tif.
redblue.f4: the red and the blue band (the last two of four: bytes 527850624 on) of the PDS's nh_pluto_color_mosaic.img
(MVIC, 650 m), whose ratio colours the mosaic, brought out by SATURATION. Pluto's three start at longitude 0.
Charon's: the same maps of it (Charon_NewHorizons_...; nh_charon_color_mosaic.img, 1 km, whole), from longitude -180.
(Then scripts/compress-tiles.py, which makes the .webp files the app loads.)
What New Horizons never saw (south of about 38 S, in the polar night) is filled smoothly from round it; so are the heights
where it has none (over half of Pluto: only the side it flew by was seen in stereo), going level away from those it has.
On Sputnik Planitia's ice, too featureless for stereo, the USGS's heights are noise (bumps of 200 m that its pictures don't
show): smoothed there (see calmed), wherever the picture's smooth too.
The heights' tiles are as make-world-tiles.py's Vesta: 16 bits (red x 256 + green, STEP m each, from LOW), a tile's samples
from its one edge to its other.
The pictures are only as fine as PICTURE_ZOOM (nearer, the USGS's own tiles are used, live); beside them, in <out>-paint, the
colours alone, at zoom PAINT_ZOOM, that src/worldPictures.js multiplies those grey tiles by (PLAIN: by one).
"""
import os
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
STEP = 10  # (this and LOW: sources.js WORLD_TILES' the same)
SATURATION = 1.8
PICTURE_ZOOM, PAINT_ZOOM, PLAIN = 3, 2, 160
# each: its maps' size, its colour bands' size, whether its maps start at longitude 0, its heights' finest tiles' zoom and LOW
WORLDS = {
    'pluto': (24888, 12444, 11487, 5744, True, 4, -6000),
    'charon': (12693, 6347, 3808, 1904, False, 3, -16000),
}
world = sys.argv.pop(1)
W, H, BAND_W, BAND_H, FROM_ZERO, HEIGHT_ZOOM, LOW = WORLDS[world]


def turned(a):
    """Map `a`, to start at longitude 180."""
    return np.roll(a, a.shape[1] // 2, 1) if FROM_ZERO else a


def save(img, out, z, y, x, ext, **kw):
    os.makedirs(f'{out}/{z}/{y}', exist_ok=True)
    img.save(f'{out}/{z}/{y}/{x}.{ext}', **kw)


def tiff(path, dtype):
    with Image.open(path) as im:
        at = im.tag_v2[273][0]
    return np.fromfile(path, dtype, W * H, offset=at).reshape(H, W)


def shrink(a, w, h):
    return np.asarray(Image.fromarray(a.astype('f4')).resize((w, h), Image.BOX))


def blur(v, r):
    """`v` smoothed: the mean of the 2r + 1 round each, along rows (round in longitude) and columns, twice."""
    for _ in range(2):
        for axis, how in ((1, 'wrap'), (0, 'edge')):
            pads = [(0, 0), (0, 0)]
            pads[axis] = (r + 1, r)
            s = np.pad(v, pads, how).cumsum(axis, dtype='f8')
            v = ((s[:, 2 * r + 1:] - s[:, :-2 * r - 1]) if axis else (s[2 * r + 1:] - s[:-2 * r - 1])).astype('f4') / (2 * r + 1)
    return v


def filled(v, ok):
    """`v` with its holes (`ok`, 0 to 1: how much of each is known) filled from what's round them: from ever coarser means."""
    h, w = v.shape
    total, weight = v * ok, ok.astype('f4')
    levels = [(total, weight)]
    while min(levels[-1][0].shape) > 2:
        t, k = levels[-1]
        hh, ww = max(t.shape[0] // 2, 1), max(t.shape[1] // 2, 1)
        levels.append((shrink(t, ww, hh), shrink(k, ww, hh)))
    t, k = levels[-1]
    out = np.full(t.shape, t.sum() / k.sum(), 'f4')
    for t, k in reversed(levels):
        pad = 4  # (round in longitude)
        up = np.pad(out, ((0, 0), (pad, pad)), 'wrap')
        s = t.shape[1] / out.shape[1]
        up = np.asarray(Image.fromarray(up).resize((t.shape[1], t.shape[0]), Image.BICUBIC, box=(pad, 0, pad + out.shape[1], out.shape[0])))
        a = np.clip(k * 1.0, 0, 1)
        out = np.where(k > 0, t / np.maximum(k, 1e-6), 0) * a + up * (1 - a)
    return out


def tiles(whole, out, z, **kw):
    for y in range(2 ** z):
        for x in range(2 ** (z + 1)):
            save(whole.crop((x * 256, y * 256, x * 256 + 256, y * 256 + 256)), out, z, y, x, 'jpg', **kw)


def picture(mosaic, redblue, out):
    n = 512 * 2 ** PICTURE_ZOOM
    w, h = 512 * 2 ** PAINT_ZOOM, 256 * 2 ** PAINT_ZOOM  # (the smooth fields: worked this small)
    k = n // w
    a = turned(tiff(mosaic, 'u1'))
    # (what it saw goes on down each column to where it ends: dark ground's not taken for unseen)
    unseen = np.logical_and.accumulate(a[::-1] == 0, 0)[::-1]
    seen = np.asarray(Image.fromarray((~unseen).astype('u1') * 255).resize((w, h), Image.BOX)) == 255
    del unseen
    full = Image.fromarray(a)
    small = np.asarray(full.resize((w, h), Image.BOX)).astype('f4')
    grey = np.asarray(full.resize((n, n // 2), Image.BOX))
    del a, full
    print('seen %.3f' % seen.mean(), flush=True)
    # its colour: red over blue (the bands' own noise and seams smoothed)
    bands = np.fromfile(redblue, '<f4')[-2 * BAND_W * BAND_H:].reshape(2, BAND_H, BAND_W)
    good = (bands > 1e-3).all(0) & (bands < 10).all(0)
    red, blue = (shrink(np.where(good, b, 0), w, h) for b in bands)
    good = shrink(good, w, h) > 0.5
    ratio = np.where(good, red / np.maximum(blue, 1e-4), 1)
    print('red / blue', np.percentile(ratio[good], [1, 10, 50, 90, 99]).round(3), flush=True)
    ratio = blur(turned(filled(np.clip(np.log(ratio), -0.3, 1.2), good)), 1) * SATURATION / 2.4  # (as it's shown, not as light)
    # the ground never seen: plain, no brighter or darker than what's round it, its edge softened
    ok = np.clip(blur(seen.astype('f4'), 1) * 2 - 1, 0, 1)
    plain = blur(filled(small, seen), 6)
    ratio, ok, plain = (Image.fromarray(f.astype('f4')) for f in (ratio, ok, plain))
    powers = (0.45, 0.02, -0.55)
    paint = Image.fromarray(np.clip(np.stack([PLAIN * np.exp(np.asarray(ratio) * p) for p in powers], -1) + 0.5, 0, 255).astype('u1'))
    tiles(paint, f'{out}-paint', PAINT_ZOOM, quality=92, subsampling=0)
    rgb = np.empty((n // 2, n, 3), 'u1')
    for y in range(0, n // 2, 512):
        t, o, p = (np.asarray(f.resize((n, 512), Image.BILINEAR, box=(0, y / k, w, (y + 512) / k))) for f in (ratio, ok, plain))
        g = grey[y:y + 512] * o + p * (1 - o)
        for c, power in enumerate(powers):
            rgb[y:y + 512, :, c] = np.clip(g * np.exp(t * power) + 0.5, 0, 255)
    whole = Image.fromarray(rgb)
    whole.resize((2048, 1024), Image.BOX).save(os.path.join(os.path.dirname(redblue), 'preview.png'))
    for z in range(PICTURE_ZOOM + 1):
        tiles(whole if z == PICTURE_ZOOM else whole.resize((512 * 2 ** z, 256 * 2 ** z), Image.LANCZOS), out, z, quality=85)


def reduced(path, dtype, w, h):
    """A map's `w` x `h` means (from longitude 180), and how much of each is known (more than -32000): a strip at a time."""
    a = tiff(path, dtype)
    v, known = np.empty((h, w), 'f4'), np.empty((h, w), 'f4')
    for y in range(0, h, 256):
        top, end = y * H / h, (y + 256) * H / h
        i, j = int(top), min(int(np.ceil(end)), H)
        strip = a[i:j]
        ok = strip > -32000
        for to, part in ((v, np.where(ok, strip, 0)), (known, ok)):
            to[y:y + 256] = np.asarray(Image.fromarray(part.astype('f4')).resize((w, 256), Image.BOX, box=(0, top - i, W, end - i)))
    return turned(v / np.maximum(known, 1e-6)), turned(known)


def calmed(v, mosaic):
    """Heights `v` with Sputnik Planitia's ice smoothed (over some 10 km), where it's low and the picture's smooth."""
    h, w = v.shape
    m = reduced(mosaic, 'u1', w, h)[0]
    smooth = lambda x: x * x * (3 - 2 * x)
    ramp = lambda a, lo, hi: smooth(np.clip((a - lo) / (hi - lo), 0, 1))
    m = np.roll(m, w // 2, 1)  # (longitude 180 in the middle: the ice lies across it)
    v = np.roll(v, w // 2, 1)
    y0, y1, x0, x1 = int((90 - 55) / 180 * h), int((90 + 30) / 180 * h), int(150 / 360 * w), int(210 / 360 * w)
    m, g = m[y0:y1, x0:x1], v[y0:y1, x0:x1]
    contrast = np.sqrt(np.maximum(blur((m - blur(m, 2)) ** 2, 3), 0)) / np.maximum(blur(m, 3), 20)
    base = blur(g, 5)
    lat = 90 - (np.arange(y0, y1) + 0.5) / h * 180
    lon = (np.arange(x0, x1) + 0.5) / w * 360
    here = np.outer(ramp(lat, -25, -20) * ramp(-lat, -50, -46), ramp(lon, 155, 158) * ramp(-lon, -206, -203))
    calm = here * ramp(-contrast, -0.22, -0.1) * ramp(-base, 500, 750)
    print('calmed %.1f million km2' % (((calm > 0.5) * np.cos(np.radians(lat))[:, None]).sum() * (2 * np.pi * 1188.3 / w) ** 2 / 1e6))
    v[y0:y1, x0:x1] = g * (1 - calm) + base * calm
    return np.roll(v, -(w // 2), 1)


def heights(dem, mosaic, out):
    # (worked at the finest tiles' spacing; each tile's samples lie at its grid's points)
    n = 512 * 2 ** HEIGHT_ZOOM
    v, known = reduced(dem, '<i2', n, n // 2)
    print('known %.3f' % (known > 0.5).mean(), 'range', v[known > 0.5].min(), v.max(), flush=True)
    v = filled(v, known > 0.5)
    if world == 'pluto':
        v = calmed(v, mosaic)
    print('filled', v.min(), v.max())
    Image.fromarray(np.clip((shrink(v, 2048, 1024) + 4000) / 32, 0, 255).astype('u1')).save(os.path.join(os.path.dirname(dem), 'heights.png'))
    north, south = v[0].mean(), v[-1].mean()
    for z in range(HEIGHT_ZOOM + 1):
        m = 2 ** z
        s = v if z == HEIGHT_ZOOM else shrink(v, 512 * m, 256 * m)
        s = np.pad(np.pad(s, ((0, 0), (1, 1)), 'wrap'), ((1, 1), (0, 0)), 'edge')
        # the grid's points: 255 to a tile, both edges in it (the same point, the same height, whichever tile)
        def tile(key):
            y, x = key
            f = np.arange(256) / 255
            cx, cy = (x + f) * 256 + 0.5, (y + f) * 256 + 0.5
            x0, y0 = np.minimum(cx.astype(int), s.shape[1] - 2), np.minimum(cy.astype(int), s.shape[0] - 2)
            fx, fy = (cx - x0)[None, :], (cy - y0)[:, None]
            g = (s[np.ix_(y0, x0)] * (1 - fx) + s[np.ix_(y0, x0 + 1)] * fx) * (1 - fy) + (s[np.ix_(y0 + 1, x0)] * (1 - fx) + s[np.ix_(y0 + 1, x0 + 1)] * fx) * fy
            if y == 0:
                g[0] = north
            if y == m - 1:
                g[-1] = south
            q = np.rint((g - LOW) / STEP).astype(int)
            assert q.min() >= 0
            save(Image.fromarray(np.stack([q >> 8, q & 255, q * 0], -1).astype('u1')), out, z, y, x, 'png', optimize=True)

        list(ThreadPoolExecutor(6).map(tile, [(y, x) for y in range(m) for x in range(2 * m)]))


if sys.argv[1] == 'picture':
    picture(*sys.argv[2:5])
else:
    heights(*sys.argv[2:5])
