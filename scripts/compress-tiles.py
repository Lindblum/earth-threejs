"""Our own worlds' tiles (public/data/worlds, public/data/dem) made small: WebP, in place of the PNGs and JPEGs that
make-world-tiles.py, make-pluto-tiles.py and make-venus-fill.py write. Run after any of them:

    python scripts/compress-tiles.py          writes each tile's .webp beside it, checks it, prints the sizes
    python scripts/compress-tiles.py --clean  then deletes the .png / .jpg of those that have one

Pictures: lossy (QUALITY). Heights: lossless, as a lossy picture would make cliffs of them; only Vesta's, in steps of
5 m, are first rounded to 10 m (as fine as Pluto's and Charon's; coarser, smooth ground would show as terraces). The same
height rounds the same in every tile, so neighbours still meet. The rings' pictures aren't touched.
"""
import os
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'data')
QUALITY, PAINT_QUALITY = 75, 90  # (paint: the small maps of colours others are multiplied by)
WIDE = {'vesta': 2, 'pluto': 1, 'charon': 1}  # (heights in 16 bits, red x 256 + green: rounded to so many of their steps)


def compress(path):
    """`path`'s .webp written; its group, sizes before and after, and the most and the mean it's off by."""
    kind, world, zoom = os.path.relpath(path, ROOT).replace('\\', '/').split('/')[:3]
    to = os.path.splitext(path)[0] + '.webp'
    im = Image.open(path)
    if kind == 'worlds':
        im = im.convert('RGB')
        im.save(to, quality=PAINT_QUALITY if world.endswith('-paint') else QUALITY, method=6)
        off = np.abs(np.asarray(im).astype(int) - np.asarray(Image.open(to).convert('RGB')))
    elif world in WIDE:
        a = np.asarray(im.convert('RGB')).astype(int)
        q = a[..., 0] * 256 + a[..., 1]
        n = WIDE[world]
        r = (q + n // 2) // n * n
        Image.fromarray(np.stack([r >> 8, r & 255, r * 0], -1).astype('u1')).save(to, lossless=True, quality=100, method=5)
        b = np.asarray(Image.open(to).convert('RGB')).astype(int)
        got = b[..., 0] * 256 + b[..., 1]
        assert (got == r).all(), path
        off = np.abs(got - q)
    else:
        im = im.convert('RGBA')
        im.save(to, lossless=True, exact=True, quality=100, method=5)
        off = np.abs(np.asarray(im).astype(int) - np.asarray(Image.open(to).convert('RGBA')))
        assert not off.any(), path
    return f'{kind}/{world}', os.path.getsize(path), os.path.getsize(to), off.max(), off.mean()


def tiles():
    for kind in ('dem', 'worlds'):
        for folder, _, files in os.walk(os.path.join(ROOT, kind)):
            for f in files:
                if f.endswith(('.png', '.jpg')) and f != 'plain.png':
                    yield os.path.join(folder, f)


if __name__ == '__main__':
    todo = list(tiles())
    if '--clean' in sys.argv:
        gone = [f for f in todo if os.path.exists(os.path.splitext(f)[0] + '.webp')]
        for f in gone:
            os.remove(f)
        print('deleted', len(gone), 'left', len(todo) - len(gone))
        sys.exit()
    groups = {}
    with Pool(6) as pool:
        for g, *row in pool.imap_unordered(compress, todo, 8):
            groups.setdefault(g, []).append(row)
    for g, rows in sorted(groups.items()):
        n = np.array(rows, float)
        print(f'{g:20} {len(n):4} tiles {n[:, 0].sum() / 1e6:6.2f} -> {n[:, 1].sum() / 1e6:5.2f} MB, off by {n[:, 2].max():.0f} at most, {n[:, 3].mean():.2f} on average')
    print('all: %.2f -> %.2f MB' % tuple(sum(r[k] for rows in groups.values() for r in rows) / 1e6 for k in (0, 1)))
