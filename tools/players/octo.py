# The Octopus: one body grown round the game's own skeleton (js/rig3d.js OctopusRig, standing still).
# Metres, y up, facing +z; his racket tentacle is at -x.
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
import numpy as np, math, time, pickle, bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy.ndimage import map_coordinates
from skimage.measure import marching_cubes
norm = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)
srgb = lambda h: np.array([((int(h[i:i+2], 16) / 255 + .055) / 1.055) ** 2.4 for i in (1, 3, 5)])
BOT = .95; H = 8e-3 * 1.35
# ---- the skeleton at rest, as in OctopusRig.step
def cubic(a, b, c, d, t): u = 1 - t; return a * u**3 + 3 * b * u*u*t + 3 * c * u*t*t + d * t**3
def leg(az):
    o = np.array([math.sin(az), 0, math.cos(az)]); a = np.array([o[0] * .19, BOT + .02, o[2] * .171]); d = o * .7; b = a + o * .32 + [0, -.08, 0]; c = d + o * .06 + [0, .32, 0]
    return np.array([cubic(a, b, c, d, k / 9) for k in range(10)] + [d + o * .07 + [0, .012, 0], d + o * .11 + [0, .05, 0]])
def arm(s):
    f = np.array([-.24 * s, BOT + .22, .02]); t = np.array([-.62 * s, .86, .26]); ou = norm(np.array([-s, 0, .3])); L = np.linalg.norm(t - f)
    b = f + ou * .18 + [0, -.12, 0]; c = t + ou * .08 + [0, -.12 - L * .12, 0]
    return np.array([cubic(f, b, c, t, k / 11) for k in range(12)])
AZ = [-2.75, -1.75, -.6, .6, 1.75, 2.75]
# tips the game's rig doesn't have (the same sums as js/people3d.js, OCTO): the walking
# tentacles trail and curl on the ground, the free one curls, the racket's coils round the handle
TRAIL = [(.07, .0), (.135, .004), (.19, .022), (.222, .060), (.222, .102), (.192, .122)]
def soften(c, n=2):
    c = c.copy()
    for _ in range(n): c[1:-1] = (c[:-2] + 2 * c[1:-1] + c[2:]) / 4
    return c
def legpts(p, az): o = np.array([math.sin(az), 0, math.cos(az)]); return soften(np.concatenate([p[:10], [p[9] + o * x + [0, y, 0] for x, y in TRAIL]]))
NC = 11; NT = 5
def tail(p, n, st): e = norm(p[-1] - p[-2]); return np.concatenate([p, [p[-1] + e * st * (k + 1) for k in range(n)]])
chains = [legpts(leg(a), a) for a in AZ] + [tail(arm(1), NC, .034), tail(arm(-1), NT, .032)]
def radii(i, n):
    k = np.arange(n)
    if i < 6: return .0085 + .100 * (1 - k / (n - 1)) ** 1.12
    if i == 7: return .010 + .068 * (1 - k / (n - 1)) ** .95
    u = np.minimum(k / 11, 1); return (.029 + .049 * (1 - u) ** .85) * (1 - .72 * np.clip((k - 11) / NC, 0, 1))
RAD = [radii(i, len(c)) for i, c in enumerate(chains)]
for i in range(6): chains[i][:, 1] = np.maximum(chains[i][:, 1], RAD[i] * .9)
# the way the suckers face at each point: down at the root, carried along without twisting
def frames(c):
    tg = norm(np.gradient(c, axis=0)); u = np.array([0, -1., 0]); O = []
    for t in tg: u = norm(u - t * (u @ t)); O.append(u)
    return tg, np.array(O)
# ---- soft noise
def noise(p, f, seed):
    g = np.random.default_rng(seed).uniform(-1, 1, (32, 32, 32)); return map_coordinates(g, (p * f).reshape(-1, 3).T % 32, order=2, mode='grid-wrap')
# ---- the head and mantle: the visor sits at .375 above the bottom, a pinch, then the big soft bag
prof = np.array([[-.10, .10], [-.04, .19], [.03, .235], [.12, .262], [.24, .284], [.35, .288], [.44, .268], [.50, .240], [.555, .246], [.63, .292], [.73, .330], [.83, .336], [.93, .304], [1.02, .236], [1.09, .150], [1.13, .070], [1.145, .0]])
from scipy.interpolate import PchipInterpolator
RP = PchipInterpolator(prof[:, 0], prof[:, 1])
def bag(p):
    y = p[:, 1] - BOT; up = np.clip((y - .48) / .6, 0, 1); x = p[:, 0]; z = (p[:, 2] + .10 * up ** 1.4) / (.93 + .05 * up); yy = np.clip(y, -.10, 1.145); r = RP(yy); q = np.hypot(x, z)
    dy = np.maximum(np.maximum(y - 1.145, -.10 - y), 0); s = np.gradient(RP(np.linspace(-.1, 1.145, 200)), 1.245 / 199); sl = np.interp(yy, np.linspace(-.1, 1.145, 200), s)
    d = (q - r) / np.sqrt(1 + np.minimum(sl ** 2, 9)); return np.where(dy > 0, np.hypot(np.maximum(q - r, 0), dy), d)
def smin(a, b, k): h = np.clip(.5 + .5 * (b - a) / k, 0, 1); return b + (a - b) * h - k * h * (1 - h)
def chainsdf(p, c, r):
    best = np.full(len(p), 9.); s0 = np.zeros(len(p))
    for k in range(len(c) - 1):
        ab = c[k + 1] - c[k]; t = np.clip(((p - c[k]) @ ab) / (ab @ ab), 0, 1); d = np.linalg.norm(p - c[k] - t[:, None] * ab, axis=1) - (r[k] + (r[k + 1] - r[k]) * t); m = d < best; best[m] = d[m]; s0[m] = (k + t)[m]
    return best, s0
if __name__ == '__main__':
    t0 = time.time(); lo = np.array([-1.0, -.03, -1.0]); hi = np.array([1.0, 2.13, 1.0]); n = np.ceil((hi - lo) / H).astype(int)
    G = np.stack(np.meshgrid(*[lo[i] + np.arange(n[i]) * H for i in range(3)], indexing='ij'), -1).reshape(-1, 3).astype(np.float32); D = np.full(len(G), .1, np.float32)
    # only cells near him
    near = np.zeros(len(G), bool); near |= (np.hypot(G[:, 0], G[:, 2]) < .46) & (G[:, 1] > .74)
    for c, r in zip(chains, RAD):
        for k in range(len(c)): lo_, hi_ = c[k] - r[k] - .045, c[k] + r[k] + .045; near |= ((G > lo_) & (G < hi_)).all(1)
    ix = np.where(near)[0]; p = G[ix].astype(np.float64); print('cells', len(ix), time.time() - t0)
    d = bag(p); L = []
    for c, r in zip(chains, RAD): q, s = chainsdf(p, c, r); L.append((q, s))
    legs = L[0][0]
    for i in range(1, 6): legs = smin(legs, L[i][0], .035 + .10 * np.clip((p[:, 1] - .66) / .22, 0, 1))        # the web between them, near the body
    d = smin(d, legs, .10); d = smin(d, L[6][0], .075); d = smin(d, L[7][0], .075)
    # folds round the pinch, lumps and warts
    y = p[:, 1] - BOT; ang = np.arctan2(p[:, 0], p[:, 2]); top = np.clip((y - .1) / .3, 0, 1)
    d += .006 * np.sin((y - .5) * 95 + 1.4 * np.sin(ang * 2 + 1)) * np.exp(-((y - .5) / .05) ** 2) + .010 * noise(p, 6, 1) * top + .0045 * noise(p, 15, 2)
    D[ix] = d; V, F, _, _ = marching_cubes(D.reshape(n), 0, spacing=(H,) * 3); V = V + lo; F = F[:, ::-1]
    a, b, c = V[F[0]]; print('mesh', V.shape, F.shape, time.time() - t0)
    fn = np.zeros_like(V); cr = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]); [np.add.at(fn, F[:, k], cr) for k in range(3)]; N = norm(fn)
    if ((V - [0, 1.5, 0]) * N)[V[:, 1] > 1.6].sum(1).mean() < 0: F = F[:, ::-1]; N = -N
    # drop loose crumbs
    from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components
    g = coo_matrix((np.ones(len(F) * 2), (np.r_[F[:, 0], F[:, 1]], np.r_[F[:, 1], F[:, 2]])), (len(V),) * 2); _, lab = connected_components(g, False); keep = lab == np.bincount(lab).argmax(); mp = np.cumsum(keep) - 1; F = mp[F[keep[F].all(1)]]; V = V[keep]; N = N[keep]
    pickle.dump(dict(V=V, F=F, N=N), open(WORK + 'octo0.pkl', 'wb')); print('done', V.shape, V.min(0).round(3), V.max(0).round(3), time.time() - t0)
