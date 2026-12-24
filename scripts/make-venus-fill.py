"""The gaps in Magellan's radar map of Venus (NASA Trek's Venus_Magellan_C3-MDIR_Global_Mosaic_2025m: 7% never imaged),
filled from Trek's coarser gap-filled mosaic, as grey tiles at zoom 4 (2 x 1 at zoom 0), for under the map's own:

    python scripts/make-venus-fill.py grey colour public/data/worlds/venus-fill

(Then scripts/compress-tiles.py, which makes the .webp files the app loads.)
grey, colour: folders of the two mosaics' zoom 4 tiles, {row}-{column}.png (512 each; the other:
Venus_Magellan_C3-MDIR_Colorized_Global_Mosaic_4641m). The coloured one's patches are of other brightness than the ground
round them, so only its detail is taken: its brightness less its own local mean, over the map's, carried in from the gap's edges.
"""
import os
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, gaussian_filter

grey, colour, out = sys.argv[1:4]
ROWS, COLS = 16, 32


def mosaic(folder, mode):
    img = Image.new(mode, (COLS * 256, ROWS * 256))
    keys = [(y, x) for y in range(ROWS) for x in range(COLS)]
    for (y, x), tile in zip(keys, ThreadPoolExecutor(8).map(lambda k: Image.open(f'{folder}/{k[0]}-{k[1]}.png').convert(mode), keys)):
        img.paste(tile, (x * 256, y * 256))
    return np.asarray(img).astype('f4')


g = mosaic(grey, 'LA')
fill = mosaic(colour, 'RGB') @ np.array([0.3, 0.59, 0.11], 'f4')
gap = binary_dilation((g[..., 1] < 250) | (g[..., 0] <= 3), iterations=2)  # (its edges are blended with black)
have = (~gap).astype('f4')
g = g[..., 0]


def blur(a, s):
    return gaussian_filter(a, s, mode=('nearest', 'wrap'))


def small(a):
    """A quarter the size: what's smooth is worked out there (the wide blurs are slow at full size)."""
    return a.reshape(a.shape[0] // 4, 4, a.shape[1] // 4, 4).mean((1, 3))


def full(a):
    return np.asarray(Image.fromarray(a.astype('f4')).resize((COLS * 256, ROWS * 256), Image.BILINEAR))


def across(values, weights):
    """`values` where `weights`, smoothly carried over the rest (from the nearest scale with enough of them), at a quarter size."""
    v, w0 = small(values * weights), small(weights)
    result, sure = np.zeros_like(v), np.zeros_like(v)
    for s in (1.5, 5, 15, 40):
        w = blur(w0, s)
        k = np.clip(w * 5, 0, 1) * (1 - sure)
        result += blur(v, s) / np.maximum(w, 1e-6) * k
        sure += k
    return result + (1 - sure) * v.sum() / w0.sum()


gaps = gap.astype('f4')
base = full(across(g, have))
# (inside the gaps, less the filler's own mean; its contrast scaled to the map's round them)
detail = fill - full(across(fill, gaps))
near = have * full(blur(small(gaps), 10)) > 0.02
k = min(1, (g - base)[near].std() / detail[gap].std())
print(f'gaps {100 * gap.mean():.1f}%, contrast x {k:.2f}')
soft = blur(gaps, 1.5)  # (the detail fading in over a pixel or two)
made = np.where(gap, base + detail * k * soft, base).clip(0, 255).astype('uint8')
if len(sys.argv) > 4:  # (a look at the whole)
    Image.fromarray(np.where(gap, made, g).astype('uint8')).resize((2048, 1024)).save(sys.argv[4])
for y in range(ROWS):
    os.makedirs(f'{out}/4/{y}', exist_ok=True)
    for x in range(COLS):
        Image.fromarray(made[y * 256:y * 256 + 256, x * 256:x * 256 + 256]).save(f'{out}/4/{y}/{x}.jpg', quality=82)
