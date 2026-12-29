# The cracks in the daytime deck (models/day/ground.jpg), drawn over the bake.
#
# Blender's cell pattern gives dead straight cracks of one width, which look
# painted on in low sunlight. These wander, fork, swell and die out, and are
# shaded as what they are: a slot with chipped edges in a flat slab, with the
# sun low from the left (SUN_EL, SUN_AZ as in day.py). So the edge facing the
# sun catches the light and the other falls into shade. Where one crosses the
# court, the paint has flaked off beside it.
#
# Usage: python cracks.py ground_from_bake.jpg OUT_DIR   (needs numpy, scipy, Pillow)
#        writes ground.jpg and ground_2k.jpg
import math, os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

SUN_EL, SUN_AZ = 17, -62
X0, X1, Y0, Y1 = -30.0, 30.0, -21.8, 17.8     # the ground's extent in metres (GROUND in js/render3d.js)
SLAB = 6.0                                    # saw-cut joints (scene.py)
SS = 2                                        # drawn this much finer than the picture
rng = np.random.default_rng(23)

# ------------------------------------------------ where they run
def wander(p, heading, length, step=0.012):
    """A crack's path: it keeps roughly to its heading, with kinks at every size."""
    n = max(8, int(length / step)); s = np.arange(n) * step
    turn = np.zeros(n)
    for size, amp in ((1.6, 0.42), (0.5, 0.40), (0.16, 0.42), (0.05, 0.42)):   # (kinks this far apart, this many radians)
        k = np.cumsum(rng.uniform(0.35, 1.65, int(length / size) + 3) * size) - size
        turn += np.interp(s, k, rng.normal(0, amp, len(k))) if size > 0.3 else rng.normal(0, amp, len(k))[np.clip(np.searchsorted(k, s), 0, len(k) - 1)]
    a = heading + turn
    return np.stack([p[0] + np.cumsum(np.cos(a)) * step, p[1] + np.cumsum(np.sin(a)) * step], 1), a

def swell(n, step=0.012):
    """How the width changes along it (about 1, now and then nearly closed or twice as wide)."""
    v = gaussian_filter(rng.normal(size=n), 0.25 / step, mode='nearest'); v /= v.std() + 1e-9
    f = gaussian_filter(rng.normal(size=n), 0.04 / step, mode='nearest'); f /= f.std() + 1e-9
    return np.clip(1 + 0.45 * v + 0.3 * f, 0.12, 2.6)

P, W, C = [], [], []      # points, half width (m), chipping (m)
def crack(p, heading, length, half, depth=0):
    pts, a = wander(p, heading, length); n = len(pts); t = np.linspace(0, 1, n)
    taper = np.clip((1 - t) / 0.45, 0, 1) ** 0.7 * (np.clip(t / 0.12, 0.25, 1) if depth == 0 else 1)
    w = half * swell(n) * taper
    chip = np.clip(gaussian_filter(rng.normal(size=n), 6, mode='nearest') * 4.5 - 0.35, 0, 1.6) * 0.022 * taper * (half / 0.006)
    P.append(pts); W.append(w); C.append(chip)
    if depth > 1: return
    for _ in range(rng.poisson(length * (0.45 if depth == 0 else 0.3))):
        i = int(rng.uniform(0.12, 0.8) * n)
        crack(pts[i], a[max(0, i - 40):i + 40].mean() + rng.choice([-1, 1]) * rng.uniform(0.5, 1.15), length * rng.uniform(0.12, 0.4), max(w[i], half * 0.5) * rng.uniform(0.4, 0.75), depth + 1)

# most start at a joint, where a slab is weakest, and cross the slab
for gx in range(-5, 5):
    for gy in range(-4, 3):
        if rng.random() > 0.8: continue
        side, u = rng.integers(4), rng.uniform(0.15, 0.85) * SLAB
        x, y = gx * SLAB, gy * SLAB
        p, h = [((x + u, y), 0.5), ((x + SLAB, y + u), 1.0), ((x + u, y + SLAB), 1.5), ((x, y + u), 0.0)][side]
        crack(p, h * math.pi + rng.normal(0, 0.45), rng.uniform(3.0, 9.0), rng.uniform(0.003, 0.0085))
P, W, C = np.concatenate(P), np.concatenate(W), np.concatenate(C)

# ------------------------------------------------ the picture
src = Image.open(sys.argv[1]).convert('RGB'); GW, GH = src.size
lin = lambda v: np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)
srgb = lambda v: np.where(v <= 0.0031308, v * 12.92, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - 0.055)
img = lin(np.asarray(src).astype(np.float32) / 255)
px = (X1 - X0) / GW; fine = px / SS
el, az = math.radians(SUN_EL), math.radians(SUN_AZ)
sx, sy = math.sin(az), math.cos(az)           # towards the sun, on the ground (y up the picture)
tree = cKDTree(P)

def noise(shape, size, seed):
    """Smooth noise, about -1..1, with features `size` metres across."""
    r = np.random.default_rng(seed); k = max(1.0, size / fine)
    g = r.normal(size=(int(shape[0] / k) + 4, int(shape[1] / k) + 4)).astype(np.float32)
    yy, xx = np.mgrid[0:shape[0], 0:shape[1]].astype(np.float32) / k
    return map_coordinates(g, [yy, xx], order=1, mode='wrap')

T = 256                                       # tile by tile: only a few hold a crack
R, B = img[..., 0], img[..., 2]
out = img.copy()
gy_, gx_ = np.mgrid[0:GH, 0:GW]
mx, my = X0 + (gx_[0] + 0.5) * px, Y1 - (gy_[:, 0] + 0.5) * px
# bare concrete in the sun, for where paint has gone: the typical colour beside the court
strip = img[(my > -16) & (my < -13)][:, (np.abs(mx) < 4)].reshape(-1, 3)
bare = np.median(strip, 0)
for ty in range(0, GH, T):
    for tx in range(0, GW, T):
        cx, cy = X0 + (tx + T / 2) * px, Y1 - (ty + T / 2) * px
        if not tree.query_ball_point((cx, cy), T * px * 0.75 + 0.1, return_length=True): continue
        h, w = min(T, GH - ty), min(T, GW - tx); PAD = 4
        H, Wd = (h + 2 * PAD) * SS, (w + 2 * PAD) * SS
        jj, ii = np.mgrid[0:H, 0:Wd]
        X = X0 + (tx - PAD) * px + (ii + 0.5) * fine; Y = Y1 - (ty - PAD) * px - (jj + 0.5) * fine
        d, i = tree.query(np.stack([X.ravel(), Y.ravel()], 1), distance_upper_bound=0.16, workers=-1)
        d = d.reshape(H, Wd); i = np.minimum(i, len(P) - 1).reshape(H, Wd); far = ~np.isfinite(d); d = np.where(far, 1.0, d)
        seed = ty * 7919 + tx
        n1, n2 = noise((H, Wd), 0.02, seed), noise((H, Wd), 0.05, seed + 1)
        half, chip = W[i], C[i] * np.clip(1 + 0.9 * n2, 0, 2.4)
        # the slab's surface beside the slot: chipped edges slope down to it, roughly
        edge = half + chip + 0.004
        z = -np.clip(1 - np.maximum(d - half, 0) / (edge - half), 0, 1) * (0.0012 + chip * 0.3) * (1 + 0.35 * n1)
        zy, zx = np.gradient(z, fine)
        sun = np.clip(1 + (zy * sy - zx * sx) / math.tan(el), 0.12, 1.9)      # (the light on a slope, against the flat; the picture's rows run down)
        slot = np.clip((half - d) / fine + 0.5, 0, 1)                                  # inside the crack
        # the slot is dark, but the sun gets a little way down the wall that faces it
        dx, dy = X - P[i, 0], Y - P[i, 1]
        wall = np.clip(-(dx * sx + dy * sy) / np.maximum(half, 1e-4), 0, 1)
        dark = 0.05 + 0.3 * wall ** 3 * (half < 0.007)
        dirt = 1 - 0.16 * np.exp(-(d / 0.035) ** 2) * np.clip(0.8 + 0.5 * n2, 0, 1.2) * np.clip(half / 0.004, 0, 1)
        k = sun * dirt * (1 - slot) + dark * slot
        k_shade = (0.75 + 0.25 * np.minimum(sun, 1)) * dirt * (1 - slot) + 0.12 * slot   # (no sun: only the sky's light)
        flake = np.clip((half * 0.6 + chip * 0.9 + 0.006 * np.clip(half / 0.004, 0, 1) * (1 + n1) - d) / 0.004 + 0.5, 0, 1) * (1 - slot)
        k[far] = 1; k_shade[far] = 1; flake[far] = 0
        down = lambda a: a.reshape(H // SS, SS, Wd // SS, SS).mean((1, 3))[PAD:PAD + h, PAD:PAD + w, None]
        k, k_shade, flake = down(k), down(k_shade), down(flake)
        c = img[ty:ty + h, tx:tx + w]
        xs, ys = mx[tx:tx + w][None, :], my[ty:ty + h][:, None]
        court = (np.abs(xs) < 5.6) & (np.abs(ys) < 12.2)
        lit = np.where(court, 1.0, np.clip((R[ty:ty + h, tx:tx + w] / np.maximum(B[ty:ty + h, tx:tx + w], 1e-4) - 1.0) / 0.35, 0, 1))[..., None]
        c = c * (1 - flake * lit) + bare * 1.08 * flake * lit
        out[ty:ty + h, tx:tx + w] = c * (k * lit + k_shade * (1 - lit))
im = Image.fromarray((np.clip(srgb(out), 0, 1) * 255 + 0.5).astype(np.uint8))
im.save(os.path.join(sys.argv[2], 'ground.jpg'), quality=85)
im.resize((GW // 2, GH // 2), Image.LANCZOS).save(os.path.join(sys.argv[2], 'ground_2k.jpg'), quality=88)
