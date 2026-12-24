import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
from octo import *
import export as X
from scipy.spatial import cKDTree
from PIL import Image
D = pickle.load(open(WORK + 'octo0.pkl', 'rb')); V, F, Nn = D['V'], D['F'], D['N']; t0 = time.time(); rng = np.random.default_rng(3)
CH = ['a', 'b', 'c', 'd', 'e', 'f', 'r', 'l']; BN = ['head', 'bag'] + [f'{c}{k}' for c, q in zip(CH, chains) for k in range(len(q))]; IX = {n: i for i, n in enumerate(BN)}
bind = {'head': np.array([0, BOT, 0.]), 'bag': np.array([0, BOT + .50, 0.])}; [bind.__setitem__(f'{c}{k}', q[k]) for c, q in zip(CH, chains) for k in range(len(q))]
FR = [frames(c) for c in chains]
sm = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))
def weigh(P):
    """how much each bone carries a point"""
    W = np.zeros((len(P), len(BN))); db = bag(P); q = [chainsdf(P, c, r) for c, r in zip(chains, RAD)]; dm = np.stack([a for a, _ in q], 1); near = dm.min(1)
    body = sm(.5 + (near - db) / .11) * sm((P[:, 1] - BOT + .22) / .16)
    w = 1 / (np.maximum(dm, 0) + .022) ** 4; w[:, 6:] *= np.where(dm[:, 6:] < .06, 1, 0) * 1.0; w /= w.sum(1, keepdims=True)
    for i, (c, (_, s)) in enumerate(zip(CH, q)):
        k = np.clip(np.floor(s).astype(int), 0, len(chains[i]) - 2); t = s - k
        np.add.at(W, (np.arange(len(P)), [IX[f'{c}{j}'] for j in k]), w[:, i] * (1 - t) * (1 - body)); np.add.at(W, (np.arange(len(P)), [IX[f'{c}{j + 1}'] for j in k]), w[:, i] * t * (1 - body))
    b = sm((P[:, 1] - BOT - .44) / .20); W[:, 0] += body * (1 - b); W[:, 1] += body * b; return W, dm, q, body
parts = []
def add(name, mat, v, f, c, w, uv=None): parts.append(dict(name=name, mat=mat, v=np.asarray(v), f=[list(map(int, q)) for q in f], uv=np.zeros((len(v), 2)) if uv is None else uv, c=np.tile(c, (len(v), 1)) if np.ndim(c) == 1 else np.asarray(c), w=w))
# ---- the skin's colours: deep plum with rosy and violet patches, freckles, pale under the tentacles
W, dm, Q, body = weigh(V)
deep, mid, rose, pale = srgb('#33154f'), srgb('#54287a'), srgb('#7b3a7c'), srgb('#e3a9b4')
n1, n2, n3 = noise(V, 5, 5), noise(V, 13, 6), noise(V, 30, 7); m = sm(.5 + .7 * n1 + .5 * n2)[:, None]; ro = sm(.2 + .8 * noise(V, 6, 8) + .5 * n2)[:, None] * .6
C = deep * (1 - m) + mid * m; C = C * (1 - ro) + rose * ro; fr = sm((n3 - .32) / .2)[:, None] * .55; C = C * (1 - fr) + deep * .5 * fr
back = sm((V[:, 1] - BOT - .55) / .5)[:, None]; C *= 1 + .25 * back
i0 = dm.argmin(1); under = np.zeros(len(V))
for i in range(8):
    j = np.where((i0 == i) & (body < .6))[0]; s = Q[i][1][j]; k = np.clip(np.round(s).astype(int), 0, len(chains[i]) - 1); under[j] = (Nn[j] * FR[i][1][k]).sum(1) * sm((s - .4) / 1.2) * (1 - body[j])
uu = sm((under - .30) / .38)[:, None]; edge = np.exp(-((under - .32) / .10) ** 2)[:, None]; C = C * (1 - uu) + pale * (.62 + .2 * n2[:, None]) * uu; C *= 1 - .35 * edge
add('skin', 'skin', V, F, C, W)
# ---- suckers, two rows, smaller towards the tip
tree = cKDTree(V); SV = []; SF = []; SC = []
prof2 = [(1.0, -.12), (.93, .36), (.52, .20), (0, .06)]; K = 6
for i, c in enumerate(chains):
    tg, un = FR[i]; ln = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]); at = .13 if i < 6 else .16; row = 0
    while at < ln[-1] - .02:
        k = np.interp(at, ln, np.arange(len(c))); j = min(int(k), len(c) - 2); t = k - j; ce = c[j] * (1 - t) + c[j + 1] * t; T = norm(tg[j] * (1 - t) + tg[j + 1] * t); U = norm(un[j] * (1 - t) + un[j + 1] * t); S = np.cross(T, U); R = RAD[i][j] * (1 - t) + RAD[i][j + 1] * t; rs = max(.0042, R * .32)
        for sd in (-1, 1):
            a0 = .42 * sd; o = norm(U * math.cos(a0) + S * math.sin(a0)); q, idx = tree.query(ce + o * R + T * (rs * .55 * sd)); p0 = V[idx]
            if q > R * .8: continue
            e1 = norm(np.cross(o, T)); e2 = np.cross(o, e1); b = len(SV)
            for ri, (rr, hh) in enumerate(prof2[:-1]):
                for a in range(K): th = 2 * np.pi * a / K; SV.append(ce + o * R + T * (rs * .55 * sd) + (e1 * math.cos(th) + e2 * math.sin(th)) * rs * rr + o * rs * hh); SC.append(pale * [.50, 1.05, .42][ri])
            SV.append(ce + o * R + T * (rs * .55 * sd) + o * rs * .02); SC.append(pale * .16)
            for ri in range(2):
                for a in range(K): x, y = b + ri * K + a, b + ri * K + (a + 1) % K; SF.append([x, y, y + K, x + K])
            for a in range(K): SF.append([b + 2 * K + a, b + 2 * K + (a + 1) % K, b + 3 * K])
        at += rs * 2.6
SV = np.array(SV); print('suckers', len(SV) // 19)
f0 = SF[0]; 
Ws, *_ = weigh(SV)
# (each sucker moves as one: all its points take its middle's weights)
g = np.arange(len(SV)) // (3 * K + 1); mid_ = (g + 1) * (3 * K + 1) - 1; Ws = Ws[mid_]
cn = np.cross(SV[SF[0][1]] - SV[SF[0][0]], SV[SF[0][2]] - SV[SF[0][0]]); ce0 = SV[:K].mean(0)
if cn @ (SV[SF[0][0]] - ce0) < 0: SF = [q[::-1] for q in SF]
add('suckers', 'skin', SV, SF, np.array(SC), Ws)
# ---- the visor: black glass over his eyes, in a thin dark rim
bv = BVHTree.FromPolygons([Vector(p) for p in V], F.tolist())
VY, VA, VH = .355, .84, .088; RI, SG = 8, 44
def skinat(y, az, off):
    d = np.array([math.sin(az), 0, math.cos(az)]); o = np.array([0, BOT + y, 0]) + d * .7; h = bv.ray_cast(Vector(o), Vector(-d), .7); return np.array(h[0]) + d * off
vv = [skinat(VY, 0, .020)]; 
for k in range(1, RI + 1):
    rho = k / RI
    for j in range(SG): th = 2 * np.pi * j / SG; ss = lambda x: np.sign(x) * abs(x) ** .82; vv.append(skinat(VY + ss(math.sin(th)) * rho * VH, ss(math.cos(th)) * rho * VA, .020 * (1 - rho ** 5) + .006))
VVs = np.array(vv)
for _ in range(3):      # smooth glass, not the skin's lumps
    G = VVs[1:].reshape(RI, SG, 3); G2 = G.copy(); G2[1:-1] = (G[1:-1] * 2 + np.roll(G[1:-1], 1, 1) + np.roll(G[1:-1], -1, 1) + G[:-2] + G[2:]) / 6; VVs[1:] = G2.reshape(-1, 3)
vf = [[0, 1 + j, 1 + (j + 1) % SG] for j in range(SG)] + [[1 + (k - 1) * SG + j, 1 + k * SG + j, 1 + k * SG + (j + 1) % SG, 1 + (k - 1) * SG + (j + 1) % SG] for k in range(1, RI) for j in range(SG)]
one = lambda n, w='head': np.eye(len(BN))[np.full(n, IX[w])]
a, b, c_ = VVs[vf[0]]; 
if np.cross(b - a, c_ - a)[2] < 0: vf = [q[::-1] for q in vf]
add('visor', 'glass', VVs, vf, (.5, .5, .5), one(len(VVs)))
def tube(path, r, n, closed, col, w, mat, name):
    path = np.array(path); m = len(path); tg = norm(np.roll(path, -1, 0) - np.roll(path, 1, 0)) if closed else norm(np.gradient(path, axis=0)); u = norm(np.cross(tg, [0, 1, .01])); q = np.cross(tg, u); v = np.stack([path + r * (u * math.cos(2 * np.pi * a / n) + q * math.sin(2 * np.pi * a / n)) for a in range(n)], 1).reshape(-1, 3)
    f = [[i * n + j, i * n + (j + 1) % n, ((i + 1) % m) * n + (j + 1) % n, ((i + 1) % m) * n + j] for i in range(m if closed else m - 1) for j in range(n)]
    e = np.cross(v[f[0][1]] - v[f[0][0]], v[f[0][2]] - v[f[0][0]])
    if e @ (v[0] - path[0]) < 0: f = [z[::-1] for z in f]
    add(name, mat, v, f, col, np.repeat(w, n, 0) if len(w) == m else w)
rim = VVs[1 + (RI - 1) * SG:]; tube(rim, .0075, 5, True, (.10, .10, .13), one(SG), 'glass', 'rim')
# ---- lights: dots over the bag and down the tentacles, a line of them down his back, a ring where they meet
dv = []; df = []; dc = []; cy, pk = srgb('#62f5e6'), srgb('#ff5fb8')
def dot(p, n, r, col):
    e1 = norm(np.cross(n, [.3, 1, .2])); e2 = np.cross(n, e1); b = len(dv)
    for rr, hh in ((1, -.15), (.7, .42)):
        for a in range(6): th = np.pi * a / 3; dv.append(p + r * (rr * (e1 * math.cos(th) + e2 * math.sin(th)) + hh * n)); dc.append(col)
    dv.append(p + n * r * .62); dc.append(col)
    for a in range(6): x, y = b + a, b + (a + 1) % 6; df.append([x, y, y + 6, x + 6]); df.append([x + 6, y + 6, b + 12])
def onhead(y, az):
    d = np.array([math.sin(az), 0, math.cos(az)]); o = np.array([0, BOT + y, -.10 * np.clip((y - .48) / .6, 0, 1) ** 1.4]); h = bv.ray_cast(Vector(o + d * .7), Vector(-d), .7); return np.array(h[0]), np.array(h[1])
taken = []
for _ in range(900):
    y, az = rng.uniform(.52, 1.08), rng.uniform(-np.pi, np.pi)
    if abs(abs(az) - np.pi) < .22: continue
    p, n = onhead(y, az)
    if all(np.linalg.norm(p - q) > .105 for q in taken): taken.append(p); dot(p, n if n @ (p - [0, BOT + y, 0]) > 0 else -n, rng.uniform(.0065, .0115), pk if rng.random() < .3 else cy)
    if len(taken) >= 46: break
for y in np.arange(.10, 1.07, .042): p, n = onhead(y, np.pi); dot(p, n if n[2] < 0 else -n, .0085, cy)
for i, c in enumerate(chains):
    tg, un = FR[i]; N_ = 10 if i < 6 else 7; last = len(c) - 4 if i != 6 else 10
    for s in np.linspace(1.2, last, N_):
        j = int(s); t = s - j; ce = c[j] * (1 - t) + c[j + 1] * t; o = norm(-un[j] + np.cross(tg[j], un[j]) * rng.uniform(-.55, .55)); h = bv.ray_cast(Vector(ce + o * .3), Vector(-o), .3)
        if h[0] is not None: n = np.array(h[1]); dot(np.array(h[0]), n if n @ o > 0 else -n, .0045 + .055 * RAD[i][j], cy)
dv = np.array(dv); Wd, *_ = weigh(dv); g = np.arange(len(dv)) // 13; Wd = Wd[g * 13 + 12]
e = np.cross(dv[df[0][1]] - dv[df[0][0]], dv[df[0][2]] - dv[df[0][0]]); 
if e @ (dv[df[0][0]] - dv[:6].mean(0)) < 0: df = [q[::-1] for q in df]
add('dots', 'glow', dv, df, np.array(dc), Wd)
# ---- the band on his racket tentacle: rubber, with a strip of light
c = chains[6]; tg, un = FR[6]; 
for nm, mat, half, off, col in (('band', 'glass', .026, .007, (.12, .12, .15)), ('bandlight', 'glow', .0065, .0095, srgb('#3fe8ff'))):
    vb = []; s0 = 7.3; j = 7; t = .3; ce = c[j] * (1 - t) + c[j + 1] * t; T = tg[j]; U = un[j]; S = np.cross(T, U); M = 22; pr = [(-1, -.6), (-.9, 1), (.9, 1), (1, -.6)]
    rr = []
    for a in range(M): o = U * math.cos(2 * np.pi * a / M) + S * math.sin(2 * np.pi * a / M); h = bv.ray_cast(Vector(ce + o * .2), Vector(-o), .2); rr.append(np.linalg.norm(np.array(h[0]) - ce))
    rr = np.maximum(rr, np.mean(rr))
    for a in range(M):
        o = U * math.cos(2 * np.pi * a / M) + S * math.sin(2 * np.pi * a / M); vb += [ce + T * half * x + o * (rr[a] + off * (z if z > 0 else z * .8)) for x, z in pr]
    fb = [[a * 4 + k, ((a + 1) % M) * 4 + k, ((a + 1) % M) * 4 + k + 1, a * 4 + k + 1] for a in range(M) for k in range(3)]; vb = np.array(vb); e = np.cross(vb[fb[1][1]] - vb[fb[1][0]], vb[fb[1][2]] - vb[fb[1][0]])
    if e @ (vb[fb[1][0]] - ce) < 0: fb = [q[::-1] for q in fb]
    w = np.zeros((len(vb), len(BN))); w[:, IX['r7']] = .7; w[:, IX['r8']] = .3; add(nm, mat, vb, fb, col, w)
print('parts', time.time() - t0)
MATS = dict(skin=('skin',), glass=('glass',), glow=('glow',)); 
def figure(ratio, shade):
    M = X.merge(parts, MATS, ratio, lambda p: None)
    for m in M:
        if m['name'] == 'skin': m['n'] = np.where(np.isfinite(m['n']), m['n'], 0)
    X.ao(M, dist=.30, rays=36); C1 = X.merge([p for p in parts if p['name'] == 'skin'], dict(cast=('skin',)), dict(skin=shade), None)[0]; C1['ao'] = np.ones(len(C1['v'])); C1['bare'] = True
    for m in M: m['uv'] = m['uv'] * 0
    return M + [C1]
print({p['name']: sum(len(q) - 2 for q in p['f']) for p in parts})
X.glb(WORK + 'out/octopus.glb', figure(dict(skin=.10, suckers=1), .018), BN, bind)
# (and the light one for the Smooth and Balanced graphics)
X.glb(WORK + 'out/octopus_light.glb', figure(dict(skin=.023, suckers=.13, visor=.25, rim=.25, dots=.30, band=.5, bandlight=.5), .007), BN, bind); print(time.time() - t0)
print('EYE', [round(float(np.linalg.norm(skinat(VY, a, .0)[[0, 2]])), 4) for a in (-.3, 0, .3)])
# ---- the skin's fine grain, to tile over him: warts and pores (height in grey)
S = 256; yy, xx = np.mgrid[0:S, 0:S] / S; h = np.zeros((S, S)); r2 = np.random.default_rng(8)
def worley(n):
    p = (np.stack(np.mgrid[0:n, 0:n], -1).reshape(-1, 2) + r2.uniform(.1, .9, (n * n, 2))) / n; p = np.concatenate([p + [i, j] for i in (-1, 0, 1) for j in (-1, 0, 1)]); return cKDTree(p).query(np.stack([yy, xx], -1).reshape(-1, 2), k=2)[0].reshape(S, S, 2) * n
a = worley(9); b = worley(21); c = worley(46); h = .55 * np.clip(1 - a[..., 0] * 1.3, 0, 1) ** 1.6 + .35 * np.clip(1 - b[..., 0] * 1.25, 0, 1) + .22 * np.clip((c[..., 1] - c[..., 0]) * 1.4, 0, 1)
h = (h - h.min()) / (h.max() - h.min()); Image.fromarray((h * 255).astype(np.uint8)).save(WORK + 'out/octopus-grain.png')
