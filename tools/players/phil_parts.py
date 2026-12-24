# Everything the Philosopher wears, built on his body: each part = verts, faces, uv, colour, weights, material
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
import numpy as np, math, human as H, phil_body as P, mhp
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy.spatial import ConvexHull, cKDTree
N = P.NAMES + ['skF.L', 'skF.R', 'skS.L', 'skS.R', 'skB.L', 'skB.R', 'mane']; IX = {n: i for i, n in enumerate(N)}
SK = {'skF.L': (.075, .10), 'skF.R': (-.075, .10), 'skS.L': (.15, 0), 'skS.R': (-.15, 0), 'skB.L': (.075, -.10), 'skB.R': (-.075, -.10)}
v = P.build()[:P.NB]; f, fu, uv = H.base_faces(); f = np.array(f); fu = np.array(fu)
WB = np.zeros((len(v), len(N))); WB[:, :len(P.NAMES)] = P.WM[:P.NB]
norm = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)
def normals(V, F):
    n = np.zeros_like(V); F = np.asarray(F); a = V[F[:, 0]]; b = V[F[:, 1]]; c = V[F[:, 2]]; d = V[F[:, -1]]
    fn = np.cross(c - a, d - b) if F.shape[1] == 4 else np.cross(b - a, c - a)
    for k in range(F.shape[1]): np.add.at(n, F[:, k], fn)
    return norm(n)
_e = P.T['head'][0] @ P.J('eye.L') + P.T['head'][1]; _h = np.clip((v[:, 1] - _e[1] - .02) / .085, 0, 1); v[:, 1] += .020 * _h * _h * (3 - 2 * _h) * (WB[:, IX['head']] > .5)
nb = normals(v, f)
bvh = BVHTree.FromPolygons([Vector(p) for p in v], f.tolist())
tree = cKDTree(v)
srgb = lambda h: np.array([((int(h[i:i+2], 16) / 255 + .055) / 1.055) ** 2.4 if int(h[i:i+2], 16) > 10 else int(h[i:i+2], 16) / 255 / 12.92 for i in (1, 3, 5)])
parts = []
def add(name, mat, V, F, UV=None, C=None, W=None, smooth=True):
    V = np.asarray(V, float); C = np.tile(np.asarray(C if C is not None else (1, 1, 1), float), (len(V), 1)) if C is None or np.ndim(C) == 1 else np.asarray(C)
    if W is None: W = WB[tree.query(V)[1]]
    elif isinstance(W, str): w = np.zeros((len(V), len(N))); w[:, IX[W]] = 1; W = w
    parts.append(dict(name=name, mat=mat, v=V, f=[list(map(int, q)) for q in F], uv=np.asarray(UV) if UV is not None else np.zeros((len(V), 2)), c=C, w=W)); return parts[-1]
rng = np.random.default_rng(11)

# ---- the chiton (phil_cloth.py)
c = np.load(WORK + 'cloth.npz'); cv = c['verts']; cv = np.stack([cv[:, 0], cv[:, 2], -cv[:, 1]], 1); cf = c['faces']; NU, R, BR = int(c['nu']), int(c['rows']), int(c['belt'])
_E = {}
for q in cf:
    for i in range(4): e = tuple(sorted((q[i], q[(i + 1) % 4]))); _E[e] = _E.get(e, 0) + 1
_nb = {}
for a, b in _E: _nb.setdefault(a, set()).add(b); _nb.setdefault(b, set()).add(a)
_bd = {a: [] for e, k in _E.items() if k == 1 for a in e if a >= NU * 2}
for e, k in _E.items():
    if k == 1 and e[0] in _bd and e[1] in _bd: _bd[e[0]].append(e[1]); _bd[e[1]].append(e[0])
_near = set(_bd)
for _ in range(4): _near |= {y for x in _near for y in _nb[x]}
_near -= set(_bd)
for _ in range(14):
    n2 = cv.copy()
    for i, l in _bd.items():
        if len(l) == 2: n2[i] = (cv[i] * 1.0 + cv[l].mean(0)) / 2
    for i in _near: n2[i] = (cv[i] + cv[list(_nb[i])].mean(0)) / 2
    cv = n2
BELT = cv[BR * NU:(BR + 1) * NU, 1].mean(); HEM = cv[:NU, 1].mean()
# (the folds are drawn in under the belt, or it shows through them in slits)
row = cv[BR * NU:(BR + 1) * NU].copy(); mid = row.mean(0)[[0, 2]]
turn = lambda p: np.arctan2(p[:, 2] - mid[1], p[:, 0] - mid[0]); far = lambda p: np.hypot(p[:, 0] - mid[0], p[:, 2] - mid[1])
_t = np.linspace(-np.pi, np.pi, 72, endpoint=False); _r = np.array([far(row)[np.abs((turn(row) - t + np.pi) % (2 * np.pi) - np.pi) < .14].max() for t in _t])
for _ in range(4): _r = (np.roll(_r, 1) + 2 * _r + np.roll(_r, -1)) / 4
snug = lambda p: np.interp(turn(p), _t, _r, period=2 * np.pi) + .006
_d = np.abs(cv[:, 1] - BELT); _most = snug(cv) + np.maximum(0, _d - .021) * 1.3; _k = np.where(_d < .06, np.minimum(1, _most / np.maximum(far(cv), 1e-6)), 1)
cv[:, [0, 2]] = mid + (cv[:, [0, 2]] - mid) * _k[:, None]
W = WB[tree.query(cv, k=6)[1]].mean(1)
for s in ('.L', '.R'):      # the tunic follows the trunk, only a little of the arms and never the legs
    for a, k in (('armA', 1), ('armB', 1), ('foreA', 0)): j = IX[a + s]; W[:, IX['chest']] += W[:, j] * (1 - k); W[:, j] *= k
    for a in ('thigh', 'shin'): W[:, IX['pelvis']] += W[:, IX[a + s]]; W[:, IX[a + s]] = 0
u = np.clip((BELT - .02 - cv[:, 1]) / (BELT - HEM - .02), 0, 1); u = np.clip(u * 1.7, 0, 1); u = u * u * (3 - 2 * u)
ang = np.arctan2(cv[:, 2], cv[:, 0]); sk = np.stack([np.maximum(0, np.cos(ang - math.atan2(z / .10 * .9, x / .15 * 1.0))) ** 3 for x, z in SK.values()], 1); sk /= sk.sum(1, keepdims=True)
W *= (1 - u)[:, None]
for i, n in enumerate(SK): W[:, IX[n]] += u * sk[:, i]
rowv = np.zeros(len(cv)); rowv[:NU * R] = np.repeat(np.arange(R), NU)
lin = np.array([.60, .575, .55]); lav = np.array([.53, .49, .60]); gold = srgb('#d9a72e')
t = np.clip((cv[:, 1] - HEM) / .75, 0, 1)[:, None]; col = lav * (1 - t) + lin * t
hem = (np.arange(len(cv)) < NU * 3); col[hem] = gold * 1.0
uvc = np.stack([np.arctan2(cv[:, 0], cv[:, 2]) * .17 / .05, cv[:, 1] / .05], 1)
add('chiton', 'cloth', cv, cf, uvc, col, W)
cn = normals(cv, cf)
if ((cv - [0, 0, 0]) * [1, 0, 1] * cn).sum(1).mean() < 0: cf = cf[:, ::-1]; cn = -cn; parts[-1]['f'] = [list(map(int, q)) for q in cf]
add('hem', 'glow', cv[:NU * 2] + cn[:NU * 2] * .003, cf[(cf < NU * 2).all(1)], None, srgb('#ffc83c') * 1.0, W[:NU * 2])
both = BVHTree.FromPolygons([Vector(p) for p in np.concatenate([v, cv])], f.tolist() + (cf + len(v)).tolist())

# ---- helpers: a ribbon with thickness along a path, lying on a surface
def ribbon(path, out, width, thick, prof=None, closed=False):
    """path n×3, out n×3 (surface normal), width/thick scalars or n; returns verts, faces, uv: a flat band, outer face domed"""
    path = np.asarray(path); n = len(path); tg = norm(np.roll(path, -1, 0) - np.roll(path, 1, 0)) if closed else norm(np.gradient(path, axis=0)); sd = norm(np.cross(tg, out))
    w = np.broadcast_to(width, n)[:, None] / 2; h = np.broadcast_to(thick, n)[:, None]
    prof = prof or [(-1, 0), (-.85, 1), (0, 1.12), (.85, 1), (1, 0)]; m = len(prof)
    V = np.stack([path + sd * w * a + out * h * b for a, b in prof], 1).reshape(-1, 3); F = []
    ln = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    UV = np.stack([np.tile(np.linspace(0, 1, m), n), np.repeat(ln, m)], 1)
    for i in range(n if closed else n - 1):
        for j in range(m - 1): a, b = i * m + j, ((i + 1) % n) * m + j; F.append([a, a + 1, b + 1, b])
    return V, np.array(F), UV
def ring(pts, up, off, n=48, hull=True):
    """the outline of pts seen along up, as a closed loop pushed out by off"""
    up = norm(np.array(up, float)); a = norm(np.cross(up, [0, 0, 1.])); b = np.cross(up, a); q = np.stack([pts @ a, pts @ b], 1); h = q[ConvexHull(q).vertices]; c0 = h.mean(0); y = (pts @ up).mean()
    th = np.linspace(0, 2 * np.pi, n, endpoint=False); r = []
    e = np.roll(h, -1, 0) - h
    for t in th:
        d = np.array([math.cos(t), math.sin(t)]); best = 0
        for p, ed in zip(h, e):
            den = d[0] * ed[1] - d[1] * ed[0]
            if abs(den) < 1e-9: continue
            w = p - c0; s = (w[0] * ed[1] - w[1] * ed[0]) / den; k = (w[0] * d[1] - w[1] * d[0]) / den
            if s > 0 and -1e-6 <= k <= 1 + 1e-6: best = max(best, s)
        r.append(best + off)
    r = np.array(r)
    for _ in range(3): r = np.maximum(r, (np.roll(r, 1) + np.roll(r, -1)) / 2)
    d2 = np.stack([np.cos(th), np.sin(th)], 1); q = c0 + d2 * r[:, None]
    return q[:, :1] * a + q[:, 1:] * b + up * y, d2[:, :1] * a + d2[:, 1:] * b

# ---- the belt: leather, a strip of light, a round buckle
bp = cv[BR * NU:(BR + 1) * NU]; path, out = ring(bp, (0, 1, 0), .013, 56); path[:, 1] = BELT
path[:, [0, 2]] = mid + (path[:, [0, 2]] - mid) * ((snug(path) + .003) / far(path))[:, None]
V, F, U = ribbon(path, out, .040, .007, closed=True); add('belt', 'leather', V, F, U, srgb('#5b3a22'), 'pelvis')
V, F, U = ribbon(path + out * .0075, out, .009, .003, closed=True); add('beltglow', 'glow', V, F, U, srgb('#3fe8ff'), 'pelvis')

# ---- the sash: gold wool from the left shoulder across the chest to the right hip and up the back
def sash():
    way = [(.115, 1.60, .0), (.125, 1.53, .10), (.07, 1.40, .2), (-.02, 1.25, .2), (-.10, 1.12, .2), (-.165, 1.055, .08), (-.17, 1.05, -.05), (-.09, 1.14, -.2), (.0, 1.27, -.2), (.075, 1.42, -.2), (.12, 1.54, -.1)]
    from scipy.interpolate import splprep, splev
    pts = np.array(way + way[:1]); tck, _ = splprep(pts.T, s=0, per=True); q = np.stack(splev(np.linspace(0, 1, 90, endpoint=False), tck), 1); P2 = []; O = []
    for p in q:
        c0 = np.array([.06 if p[1] > 1.5 else 0, min(p[1], 1.45), .0]); d = norm(p - c0); h = both.ray_cast(Vector(c0 + d * .5), Vector(-d), .5); P2.append(np.array(h[0]) if h[0] is not None else p); O.append(d)
    P2 = np.array(P2); O = np.array(O)
    r = ((P2 - 0) * 1)
    for _ in range(4): P2 = (np.roll(P2, 1, 0) + 2 * P2 + np.roll(P2, -1, 0)) / 4
    m = 23; prof = []
    for j in range(m): s = 2 * j / (m - 1) - 1; prof.append((s, 1 + .75 * math.sin(j * 1.75 + .6) + .4 * math.sin(j * .9)))
    prof[0] = (-1, -.3); prof[-1] = (1, -.3)
    V, F, U = ribbon(P2 + O * .003, O, .115 + .02 * np.sin(np.linspace(0, 4 * np.pi, 90)), .0062, prof, closed=True)
    # pressed onto the cloth: no point under it
    for i, p in enumerate(V):
        o = O[i // m]; h = both.ray_cast(Vector(p + o * .08), Vector(-o), .16)
        if h[0] is not None:
            d = (np.array(h[0]) - p) @ o + .0035 + .0045 * max(0, prof[i % m][1])
            V[i] = p + o * d if d > -.03 else p - o * .03
    G = V.reshape(90, m, 3)
    for _ in range(2): G = (np.roll(G, 1, 0) + 2 * G + np.roll(G, -1, 0)) / 4
    return G.reshape(-1, 3), F, U, m, O
V, F, U, m, O = sash(); sb = BVHTree.FromPolygons([Vector(p) for p in V], F.tolist())
for i, p in enumerate(cv):
    o = cn[i]; h = sb.ray_cast(Vector(p + o * .025), Vector(-o), .05)
    if h[0] is not None: d = (np.array(h[0]) - p) @ o; cv[i] = p + o * min(0, d - .0035)
    elif sb.ray_cast(Vector(p), Vector(o), .02)[0] is not None: cv[i] = p - o * .003
def under(p, o): return sb.ray_cast(Vector(p - o * .03), Vector(o), .07)[0] is not None
ud = np.array([under(p, o) and under(p + np.array([0, .022, 0]), o) and under(p - np.array([0, .022, 0]), o) and under(p + np.array([.012, 0, 0]), o) and under(p - np.array([.012, 0, 0]), o) for p, o in zip(cv, cn)])
parts[0]['f'] = [list(map(int, q)) for q in cf if not ud[q].all()]
parts[0]['v'] = cv; Wc = parts[0]['w'][cKDTree(cv).query(V, k=4)[1]].mean(1)
for s in ('.L', '.R'): Wc[:, IX['chest']] += .5 * Wc[:, IX['armA' + s]]; Wc[:, IX['armA' + s]] *= .5
for n in SK: Wc[:, IX['pelvis']] += Wc[:, IX[n]]; Wc[:, IX[n]] = 0
add('sash', 'cloth', V, F, U * [.115 / .05, 1 / .05], srgb('#c9922a') * .9, Wc)
G = V.reshape(90, m, 3)
for j, k in ((1, 'a'), (m - 2, 'b')): VV, FF, UU = ribbon(G[:, j] + O * .002, O, .006, .003, closed=True); add('sash' + k, 'glow', VV, FF, UU, srgb('#ffc83c'), Wc.reshape(90, m, -1)[:, j].repeat(5, 0))

# ---- armour: shells lifted off the body's own surface
def shell(mask, off, name, mat, colr, edge=.006, mono=None):
    q = f[mask[f].all(1)]; ids = np.unique(q); mp = -np.ones(len(v), int); mp[ids] = np.arange(len(ids)); F = mp[q]; V = v[ids] + nb[ids] * (off if np.isscalar(off) else off[ids][:, None])
    E = {}
    for a in F:
        for i in range(4): e = (a[i], a[(i + 1) % 4]); E[e] = 1
    open_ = [e for e in E if (e[1], e[0]) not in E]; bd = sorted({i for e in open_ for i in e}); b2 = {i: len(V) + k for k, i in enumerate(bd)}
    V = np.concatenate([V, v[ids][bd] + nb[ids][bd] * .001]); F = F.tolist() + [[e[1], e[0], b2[e[0]], b2[e[1]]] for e in open_]
    W = np.concatenate([WB[ids], WB[ids][bd]]); return add(name, mat, V, F, V[:, [0, 1]] / .1, colr, W)
JN = P.JN
for s, sg in (('.L', 1), ('.R', -1)):
    kn, an = JN['knee' + s], JN['ankle' + s]; ax = norm(an - kn); t = (v - kn) @ ax / P.SHIN; rel = v - (kn + ((v - kn) @ ax)[:, None] * ax)
    leg = (WB[:, IX['shin' + s]] > .3) & (np.sign(v[:, 0]) == sg)
    back = norm(rel)[:, 2]
    top = .06 + .05 * np.clip(-back, 0, 1); m1 = leg & (t > top) & (t < .84) & (back > -.62)
    shell(m1, .008 + .004 * np.exp(-((t - .1) / .05) ** 2) + .003 * np.clip(back, 0, 1), 'greave' + s, 'metal', srgb('#b9c4cf'))
    # a line of light down the shin
    ln = []
    for k in np.linspace(.16, .78, 14):
        p = kn + ax * P.SHIN * k; h = bvh.ray_cast(Vector(p + np.array([0, 0, .2])), Vector((0, 0, -1)), .3); ln.append(np.array(h[0]) + [0, 0, .0125])
    VV, FF, UU = ribbon(ln, np.tile([0, 0, 1.], (14, 1)), .010, .003); add('greaveglow' + s, 'glow', VV, FF, UU, srgb('#3fe8ff'), 'shin' + s)
el, wr = JN['elbow.R'], JN['wrist.R']; ax = norm(wr - el); t = (v - el) @ ax / P.FARM
m1 = ((WB[:, IX['foreA.R']] + WB[:, IX['foreB.R']]) > .5) & (t > .34) & (t < .93)
shell(m1, .006, 'bracer', 'metal', srgb('#b9c4cf'))
for k in (.40, .88):
    q = v[(abs(t - k) < .06) & (v[:, 0] < -.3) & (WB[:, IX['foreA.R']] + WB[:, IX['foreB.R']] > .3)]; pa, ou = ring(q, ax, .004, 28); pa += ax * ((el + ax * P.FARM * k) @ ax - pa[0] @ ax)
    VV, FF, UU = ribbon(pa, ou, .008, .005, closed=True); add('bracerglow', 'glow', VV, FF, UU, srgb('#3fe8ff'), WB[tree.query(VV)[1]])

# ---- sandals: a leather sole cut to the foot, straps
for s, sg in (('.L', 1), ('.R', -1)):
    ft = (np.sign(v[:, 0]) == sg) & (v[:, 1] < .12); lo = v[ft & (v[:, 1] < .04)]; h = ConvexHull(lo[:, [0, 2]]); o = lo[h.vertices][:, [0, 2]]; c0 = o.mean(0); o = c0 + (o - c0) * 1.06
    k = len(o); y0 = v[ft][:, 1].min(); Vs = np.concatenate([np.c_[o[:, 0], np.full(k, y), o[:, 1]] for y in (y0 + .005, y0 - .013)] + [[[c0[0], y0 + .006, c0[1]]]])
    F3 = [[i, (i + 1) % k, 2 * k] for i in range(k)] + [[i, i + k, (i + 1) % k + k, (i + 1) % k] for i in range(k)]
    a = np.cross(Vs[1] - Vs[0], Vs[2 * k] - Vs[0])
    if a[1] < 0: F3 = [q[::-1] for q in F3]
    add('sole' + s, 'leather', Vs, F3, Vs[:, [0, 2]] / .1, srgb('#4a2e1a'), 'foot' + s)
    an = JN['ankle' + s]
    for z, tilt, wd in ((.115, .15, .020), (.075, .3, .016), (.03, .9, .016)):
        up = norm(np.array([0, math.sin(tilt), math.cos(tilt)])); p0 = np.array([an[0], y0 + .02, z]); q = v[ft & (abs((v - p0) @ up) < .014)]
        if len(q) < 8: continue
        pa, ou = ring(q, up, .002, 26); pa += up * (p0 @ up - pa[0] @ up); VV, FF, UU = ribbon(pa, ou, wd, .004, closed=True); add('strap', 'leather', VV, FF, UU, srgb('#6b4426'), 'foot' + s)
    q = v[(np.sign(v[:, 0]) == sg) & (abs(v[:, 1] - an[1] - .035) < .012)]; pa, ou = ring(q, (0, 1, 0), .002, 26); VV, FF, UU = ribbon(pa, ou, .018, .004, closed=True); add('anklestrap', 'leather', VV, FF, UU, srgb('#6b4426'), WB[tree.query(VV)[1]])

# ---- hair and beard: locks grown off the head, combed by a flow, kept off the skin
hd = (WB[:, IX['head']] + WB[:, IX['neck']] > .5); eyeY = (P.T['head'][0] @ P.J('eye.L') + P.T['head'][1]); topY = v[:, 1].max(); ear = v[hd & (abs(v[:, 1] - eyeY[1] + .02) < .03)]; earX = abs(ear[:, 0]).max(); earZ = ear[abs(ear[:, 0]) > earX - .006][:, 2].mean()
cz = v[hd & (v[:, 1] > eyeY[1])][:, 2]; HC = np.array([0, eyeY[1] + .035, (cz.min() + cz.max()) / 2]); chin = v[hd & (v[:, 2] > eyeY[2] - .01) & (abs(v[:, 0]) < .01)]
mouth = P.T['head'][0] @ ((P.J('oris02') + P.J('oris01', 1)) / 2) + P.T['head'][1]; jaw = P.T['head'][0] @ P.J('jaw', 1) + P.T['head'][1]
print('eye', eyeY.round(3), 'top', topY.round(3), 'ear', earX.round(3), earZ.round(3), 'HC', HC.round(3), 'mouth', mouth.round(3), 'jaw', jaw.round(3))
def hairline(p):
    """> 0 where hair grows"""
    x, y, z = p.T; front = eyeY[1] + .062 - .012 * np.exp(-(x / .012) ** 2) - np.clip((abs(x) - .035), 0, 1) * .5   # widow's peak, temples
    side = earZ + .012
    return np.where(z > side, np.minimum(y - front, .05), np.where(y > eyeY[1] - .075 - (side - z) * .55, .02, -.02)) - np.where((abs(x) > earX - .02) & (abs(z - earZ) < .025) & (y < eyeY[1] + .015), .1, 0)
def beardline(p):
    x, y, z = p.T; ch = mouth[1] + .012 - np.clip(abs(x) - .02, 0, 1) * .15 + np.clip(abs(x) - .045, 0, 1) * 2.4     # cheek line, up to the sideburns
    lips = (abs(x) < .025) & (abs(y - mouth[1] + .001) < .0075); must = (abs(x) < .040) & (y > mouth[1]) & (y < mouth[1] + .021)
    ok = ((y < ch) | must) & (z > earZ + .004) & (y > jaw[1] - .018 - (z < .06) * 0) & ~lips
    return np.where(ok, .01, -.01)
def lock(root, n0, flow, length, width, off, wave, segs, grav, curl=0):
    p = root.copy(); d = norm(n0 * .55 + flow(root)); out = [p.copy()]; ups = [n0]; st = length / segs / 3; ph = rng.uniform(0, 6.28)
    for i in range(segs * 3):
        t = (i + 1) / (segs * 3); q = bvh.find_nearest(Vector(p)); s = np.array(q[0]); nn = np.array(q[1]); dist = (p - s) @ nn
        g = np.array([0, -1, 0]); near = math.exp(-max(dist, 0) / .03)
        want = norm(flow(p) * (1 - grav * t) + g * grav * t + np.cross(nn, d) * wave * math.sin(ph + t * length / .022))
        d = norm(d * .55 + want * .45); d = norm(d - nn * (d @ nn) * near * (1 if d @ nn < 0 else .25)) ; p = p + d * st
        q = bvh.find_nearest(Vector(p)); s = np.array(q[0]); nn = np.array(q[1]); dist = (p - s) @ nn; o = off * min(1, t * 5)
        if dist < o: p = p + nn * (o - dist)
        if s[1] < eyeY[1] - .13 and dist < o * 1.6 and abs(p[0]) > .075: g = None
        if (i + 1) % 3 == 0: out.append(p.copy()); ups.append(norm(p - HC) if near < .5 else nn)
        if g is None and len(out) > 3: break
    return np.array(out), np.array(ups)
def sample(region, n, mind):
    q = f[hd[f].all(1)]; cen = v[q].mean(1); ok = region(cen) > 0; q = q[ok]; ar = np.linalg.norm(np.cross(v[q[:, 2]] - v[q[:, 0]], v[q[:, 3]] - v[q[:, 1]]), axis=1); pick = rng.choice(len(q), n * 14, p=ar / ar.sum()); a = rng.dirichlet((1, 1, 1, 1), len(pick)); p = (v[q[pick]] * a[:, :, None]).sum(1); k = norm((nb[q[pick]] * a[:, :, None]).sum(1)); keep = []
    for i in range(len(p)):
        if len(keep) >= n: break
        if all(((p[i] - p[j]) ** 2).sum() > mind ** 2 for j in keep[-400:]): keep.append(i)
    return p[keep], k[keep]
def grow(name, region, n, mind, flow, spec, col, wbone, cap_off):
    ps, ns = sample(region, n, mind); V = []; F = []; U = []; C = []; W = []
    prof = [(-1, -.2), (-.45, .8), (.35, 1.0), (1, -.2)]
    for p, nn in zip(ps, ns):
        L, wd, off, wave, segs, grav = spec(p); pa, up = lock(p - nn * .002, nn, flow, L, wd, off, wave, segs, grav); k = len(pa); t = np.linspace(0, 1, k)
        w = wd * np.minimum(1, .55 + t * 2.2) * np.clip((1.02 - t) * 2.6, .06, 1) ** .75; tg = norm(np.gradient(pa, axis=0)); up = norm(up - tg * (up * tg).sum(1, keepdims=True))
        vv, ff, uu = ribbon(pa, up, w, w * .42, prof); b = len(V) and sum(map(len, V)); V.append(vv); F += (ff + (b or 0)).tolist(); uu[:, 0] = uu[:, 0] * .5 + rng.random() ; uu[:, 1] = uu[:, 1] / .06 + rng.random(); U.append(uu)
        sh = rng.uniform(.72, 1.12); C.append((col[None] * sh * (.42 + .62 * np.clip(t * 1.7, 0, 1))[:, None]).repeat(4, 0)); W.append(wbone(vv, np.repeat(t, 4)))
    pt = add(name, 'hair', np.concatenate(V), F, np.concatenate(U), np.concatenate(C), np.concatenate(W))
    # the cap under the locks
    m = region(v) > 0; m &= hd; q = f[m[f].all(1)]; ids = np.unique(q); mp = -np.ones(len(v), int); mp[ids] = np.arange(len(ids)); add(name + 'cap', 'hair', v[ids] + nb[ids] * cap_off, mp[q], v[ids][:, [0, 1]] / .05, col * .33, WB[ids]); print(name, len(ps), 'locks', len(F) * 2, 'tris')
SIL = srgb('#e6e8ee'); BRD = srgb('#d0d3da')
def hflow(p):
    r = p - HC; back = np.array([r[0] * 3.5, -.25 - max(0, -r[2]) * 9 - abs(r[0]) * 5, -1.0 + max(0, -r[2]) * 9]); return norm(back)
def hspec(p):
    top = max(0, (p[1] - HC[1]) / .08); front = p[2] > earZ + .03
    return (.20 + .05 * rng.random() + .03 * top, .019 + .008 * rng.random(), .008 + .012 * rng.random(), .55 + .4 * rng.random(), 7, .9)
def hbone(vv, t):
    w = np.zeros((len(vv), len(N))); k = np.clip((HC[1] - .055 - vv[:, 1]) / .10, 0, 1) * .85; w[:, IX['head']] = 1 - k; w[:, IX['mane']] = k; return w
grow('fringe', lambda p: np.where((p[:, 2] > earZ + .02) & (p[:, 1] > eyeY[1] + .05), hairline(p), -1), 60, .0085, hflow, lambda p: (.15 + .05 * rng.random(), .017 + .006 * rng.random(), .012 + .010 * rng.random(), .5 + .3 * rng.random(), 6, .6), SIL, hbone, .0035)
grow('hair', hairline, 190, .0100, hflow, hspec, SIL, hbone, .004)
def bflow(p):
    if p[1] > mouth[1] + .002 and abs(p[0]) < .05: return norm(np.array([np.sign(p[0] or 1) * 1.0, -.65, .15]))
    return norm(np.array([-p[0] * 3.0, -1.0, .22]))
def bspec(p):
    c0 = math.exp(-(p[0] / .035) ** 2); low = p[1] < mouth[1] - .012
    if p[1] > mouth[1] + .002 and abs(p[0]) < .05: return (.044 + .01 * rng.random(), .0085, .005 + .003 * rng.random(), .2, 4, .55)
    return ((.026 + .062 * c0 * low + .012 * rng.random()), .0085 + .004 * rng.random(), .004 + .008 * rng.random(), .75, 4, .55)
grow('beard', beardline, 230, .0044, bflow, bspec, BRD, lambda vv, t: WB[tree.query(np.where(vv[:, 1:2] < jaw[1], jaw, vv))[1]] * 0 + np.eye(len(N))[IX['head']], .0025)

# ---- brows and eyes
bv, bf, bfu, bu, _, _ = H.fit(np.concatenate([P.v0]), 'proxies/eyebrows_eyebrow010.pack'); bv = bv @ P.T['head'][0].T + P.T['head'][1]
for sg in (1, -1):
    xs = np.linspace(.013, .052, 9); pa = []; ou = []
    for x in xs:
        y = eyeY[1] + .021 + .006 * math.sin((x - .013) / .039 * 2.2); h = bvh.ray_cast(Vector((sg * x, y, .4)), Vector((0, 0, -1)), .5); pa.append(np.array(h[0])); ou.append(np.array(h[1]))
    pa = np.array(pa); ou = norm(np.array(ou)); wd = .0145 * np.array([.6, .9, 1, 1, .95, .85, .7, .5, .2]); VV, FF, UU = ribbon(pa[::sg], ou[::sg], wd[::sg], .005, [(-1, -.2), (-.4, .9), (.4, .9), (1, -.2)]); add('brow', 'hair', VV, FF, UU / [2, .03], SIL * .5, 'head')
ev, ef, efu, eu, ea, em = H.fit(P.v0, 'proxies/eyes_low-poly.pack'); ev = ev @ P.T['head'][0].T + P.T['head'][1]
for sg in (1, -1):
    ids = np.where(np.sign(ev[:, 0]) == sg)[0]; c0 = (ev[ids].min(0) + ev[ids].max(0)) / 2; R0 = (ev[ids].max(0) - ev[ids].min(0))[1] / 2; VV = []; FF = []; CC = []
    rings = [0, .10, .20, .22, .36, .44, .47, .62, .95, 1.4]; k = 16; cy = sg > 0     # his left eye is the cyber one
    iris = srgb('#39e6ff') if cy else srgb('#5a3b22'); pal = [(.004,) * 3] * 3 + [iris * 1.2] * 1 + [iris] * 2 + [(.55, .5, .48)] * 1 + [(.62, .58, .56)] * 3
    for r, cc in zip(rings, pal):
        for j in range(k): a = 2 * np.pi * j / k; VV.append(c0 + R0 * 1.0 * np.array([math.sin(r) * math.cos(a), math.sin(r) * math.sin(a), math.cos(r)])); CC.append(cc)
    for i in range(len(rings) - 1):
        for j in range(k): a, b = i * k + j, i * k + (j + 1) % k; FF.append([a, a + k, b + k, b])
    add('eye' + str(sg), 'eye', VV, FF, None, np.array(CC), 'head')
    if cy: q = [i for i, a in enumerate(FF) if max(a) < 6 * k and min(a) >= 3 * k]; add('cybereye', 'glow', np.array(VV) + [0, 0, .0006], [FF[i] for i in q], None, np.array(CC) * .8, 'head')

# ---- headband and laurel, sat on the hair
hv = np.concatenate([p['v'] for p in parts if p['name'] in ('hair', 'haircap')]); up = norm(np.array([0, 1, .22])); lvl = np.array([0, eyeY[1] + .050, eyeY[2]]) @ up
q = np.concatenate([hv, v[hd]]); q = q[abs(q @ up - lvl) < .012]; pa, ou = ring(q, up, -.006, 56); pa += up * (lvl - pa[0] @ up)
VV, FF, UU = ribbon(pa, ou, .015, .004, closed=True); add('band', 'glow', VV, FF, UU, srgb('#3fe8ff') * .8, 'head')
q = np.concatenate([hv, v[hd]]); l2 = lvl + .020; q = q[abs(q @ up - l2) < .012]; pa, ou = ring(q, up, -.002, 60); pa += up * (l2 - pa[0] @ up); cb = pa.mean(0)
VV, FF, UU = ribbon(pa, ou, .006, .005, closed=True); add('twig', 'metal', VV, FF, UU, gold, 'head')
LV = []; LF = []; LC = []; order = np.argsort(np.arctan2((pa - cb)[:, 0], -(pa - cb)[:, 2])); pa, ou = pa[order], ou[order]; n = len(pa)
for i in range(3, n - 3, 2):       # from the back round both sides, tips to the brow
    x = pa[i] - cb; side = 1 if x[0] > 0 else -1; tg = norm(pa[(i + 1) % n] - pa[i - 1]); fw = tg * (1 if (tg @ np.array([0, 0, 1.])) > 0 else -1)
    if abs(x[2]) > 0 and x[2] > 0: fw = tg * (1 if tg[0] * -side > 0 else -1)
    for lift in (1, -1, .1):
        L = .040 + .006 * rng.random(); ax = norm(fw * 1.0 + up * .75 * lift + ou[i] * (.25 if abs(lift) > .5 else .55)); sd = norm(np.cross(ax, ou[i])); o = norm(np.cross(sd, ax)); b = len(LV)
        for t, w, h in ((0, .1, 0), (.3, .85, .002), (.55, 1, .004), (.8, .6, .003), (1, .02, 0)):
            c0 = pa[i] + ou[i] * .003 + ax * L * t + o * h
            for s, d in ((-1, .0), (0, -.0022), (1, .0)): LV.append(c0 + sd * s * w * .0075 + o * d * w * -1); LC.append(gold * (1.15 if s else .7))
        for k in range(4):
            for j in range(2): a = b + k * 3 + j; LF.append([a, a + 1, a + 4, a + 3])
add('laurel', 'metal2', LV, LF, None, np.array(LC), 'head')

# ---- the skin that still shows
cvb = BVHTree.FromPolygons([Vector(p) for p in cv], cf.tolist()); hidden = np.zeros(len(v), bool)
for i in np.where((v[:, 1] > .74) & (v[:, 1] < 1.5) & (abs(v[:, 0]) < .2))[0]:
    n0 = nb[i]; hidden[i] = all(cvb.ray_cast(Vector(v[i] - n0 * .01), Vector(norm(n0 + np.array(d) * .6)), .16)[0] is not None for d in ((0, 0, 0), (0, 1, 0), (0, -1, 0), (1, 0, 0), (-1, 0, 0)))
keep = ~hidden[f].all(1); q = f[keep]; qu = fu[keep]
key = {}; vi = []; ui = []; nf = []
for a, b in zip(q, qu):
    r = []
    for x, y in zip(a, b):
        if (x, y) not in key: key[(x, y)] = len(vi); vi.append(x); ui.append(y)
        r.append(key[(x, y)])
    nf.append(r)
vi = np.array(vi); add('skin', 'skin', v[vi], nf, uv[np.array(ui)], (1, 1, 1), WB[vi]); parts[-1]['n'] = nb[vi]
if __name__ == '__main__':
    import pickle; pickle.dump(dict(parts=parts, names=N, joints=JN, sk=SK, belt=BELT), open(WORK + 'parts.pkl', 'wb'))
    print({p['name']: (len(p['v']), sum(len(q) - 2 for q in p['f'])) for p in parts}); print('tris', sum(len(q) - 2 for p in parts for q in p['f']))
