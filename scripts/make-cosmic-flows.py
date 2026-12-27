"""Makes public/data/cosmic-flows.bin: Layers -> Cosmic Flows (src/cosmicFlows.js), lines along the way galaxies stream.

  python scripts/make-cosmic-flows.py twompp_velocity.npy

twompp_velocity.npy (407 MB): Carrick, Turnbull, Lavaux & Hudson (2015, MNRAS 450, 317)'s velocities, worked out from where the 2M++
survey's galaxies are and how they pull, matched to measured ones: km/s against the cosmic microwave background, over what space's own
growth gives, on 257^3 points 1.5625 Mpc/h apart round us, galactic axes, smoothed over 4 Mpc/h. From https://cosmicflows.iap.fr, or
https://git.aquila-consortium.org/guilhem_lavaux/cosmicflows-deployer (media/branch/main/assets/data/twompp_velocity.npy).

Lines are begun at random places, none where one goes already, and followed both ways; they stop where others crowd.

cosmic-flows.bin: how many lines and points (uint32 each); then a column each: x, y, z of every point (int16, galactic, a
32767th of MOST), when a drift along the line would pass it (uint16, a 100th of a Mpc per 100 km/s), each line's
points (uint16), every point's speed (uint8, 5 km/s). Lines in random order.
"""
import sys
import numpy as np

H = 0.7
CELL = 400 / 256  # Mpc/h
MOST = 300  # Mpc
REACH = 190  # Mpc/h: how far out they're followed
STEP = 0.8  # Mpc/h
KEEP = 4  # (every so many steps a point's kept)
HALF = 70  # Mpc/h: the longest either way from where it's begun
SHORTEST = 14
ROOM = 10.0  # Mpc/h: a cell of the count of lines
FULL = 2  # lines a cell
SLOWEST = 40  # km/s
TRIES = 30000

v = np.load(sys.argv[1], mmap_mode='r')
assert v.shape == (3, 257, 257, 257)
v = np.array(v, dtype=np.float32)
# (component, x, y, z: so it has no swirl, and runs in on Coma, Perseus and Shapley; the README's "i running fastest" would be the other way about)


def at(p):
    """The velocity at p (Mpc/h), between the points round it."""
    g = p / CELL + 128
    i = np.clip(np.floor(g).astype(int), 0, 255)
    f = g - i
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                w = (f[0] if a else 1 - f[0]) * (f[1] if b else 1 - f[1]) * (f[2] if c else 1 - f[2])
                out = out + w * v[:, i[0] + a, i[1] + b, i[2] + c]
    return out


n = int(2 * REACH / ROOM) + 3
count = np.zeros((n, n, n), np.uint8)
cell = lambda p: tuple(((p + REACH) / ROOM + 1).astype(int))


def follow(p, way, mine):
    points = []
    p = p.copy()
    for k in range(int(HALF / STEP)):
        a = at(p)
        s = np.linalg.norm(a)
        if s < SLOWEST:
            break
        b = at(p + way * a / s * STEP / 2)  # (the midpoint's)
        s = np.linalg.norm(b)
        if s < SLOWEST:
            break
        p = p + way * b / s * STEP
        if p @ p > REACH * REACH:
            break
        c = cell(p)
        if c not in mine and count[c] >= FULL:
            break
        mine.add(c)
        points.append(p)
    return points


if __name__ == '__main__':
    rng = np.random.default_rng(1)
    lines = []
    for _ in range(TRIES):
        p = rng.uniform(-REACH, REACH, 3)
        if p @ p > REACH * REACH or count[cell(p)]:
            continue
        mine = {cell(p)}
        line = follow(p, -1, mine)[::-1] + [p] + follow(p, 1, mine)
        if len(line) * STEP < SHORTEST:
            continue
        for c in mine:
            count[c] += 1
        line = np.array(line)
        lines.append(np.concatenate([line[:-1:KEEP], line[-1:]]))
    order = rng.permutation(len(lines))
    lines = [lines[i] for i in order]
    speeds = [np.array([np.linalg.norm(at(p)) for p in l]) for l in lines]
    when = []
    for l, s in zip(lines, speeds):
        far = np.linalg.norm(np.diff(l, axis=0), axis=1) / H
        when.append(np.concatenate([[0], np.cumsum(far / np.maximum((s[1:] + s[:-1]) / 2, 60) * 100)]))
    points = np.concatenate(lines) / H
    speed = np.concatenate(speeds)
    print(len(lines), 'lines,', len(points), 'points; speeds km/s: median', np.median(speed), 'most', speed.max(), '; when, most', max(w[-1] for w in when))
    with open('public/data/cosmic-flows.bin', 'wb') as f:
        f.write(np.array([len(lines), len(points)], '<u4').tobytes())
        f.write(np.round(points.T / MOST * 32767).astype('<i2').tobytes())
        f.write(np.clip(np.round(np.concatenate(when) * 100), 0, 65535).astype('<u2').tobytes())
        f.write(np.array([len(l) for l in lines], '<u2').tobytes())
        f.write(np.clip(np.round(speed / 5), 0, 255).astype('u1').tobytes())
        print(f.tell(), 'bytes')
