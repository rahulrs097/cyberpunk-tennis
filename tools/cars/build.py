"""Builds models/cars: the cars parked round the 3D courts (sedan, hatchback,
SUV, sports car, city car, van, pickup). python build.py <python with bpy, numpy, scipy,
scikit-image, pillow>; see README.md. Everything here is made from shape.py's
curves and the drawing below; no outside models or pictures."""
import json, os, struct, sys
from multiprocessing import Pool
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage
from skimage.measure import marching_cubes
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from shape import CARS

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', '..', 'models', 'cars')
norm = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)
S = 1024            # the atlas
# the atlas: the car drawn flat from the side, above, the front and the back
# (one half of it: the other mirrors it), and a patch of plain swatches.
# name: (left, top, width, height) in pixels, then the metres they span
X0, X1 = -2.44, 2.44
def charts(c):
    e = c.belt + .125
    return {'side': (0, 0, 1024, 344, X0, X1, .10, c.high), 'top': (0, 348, 1024, 224, X0, X1, 0, 1.067),
            'front': (0, 576, 396, 446, 0, .99, .10, e), 'rear': (400, 576, 396, 446, 0, .99, .10, c.high if c.inset < .05 else e)}
SW = {'tyre': (804, 580), 'rim': (836, 580), 'dark': (868, 580), 'disc': (900, 580), 'black': (932, 580), 'paint': (964, 580), 'glass': (996, 580), 'lens': (804, 612)}
PLATE = (804, 660, 216, 48)


def uv_of(c, chart, P):
    l, t, w, h, a0, a1, b0, b1 = charts(c)[chart]
    a = P[:, 0] if chart in ('side', 'top') else np.abs(P[:, 1]); b = np.abs(P[:, 1]) if chart == 'top' else P[:, 2]
    u = l + 1 + np.clip((a - a0) / (a1 - a0), 0, 1) * (w - 2); v = t + 1 + np.clip(1 - (b - b0) / (b1 - b0), 0, 1) * (h - 2)
    return np.stack([u, v], 1) / S


# ---------------------------------------------------------------- the mesh
def decimate(V, F, n):
    import bpy
    bpy.ops.wm.read_factory_settings(use_empty=True)
    me = bpy.data.meshes.new('d'); me.from_pydata(V.tolist(), [], F.tolist()); o = bpy.data.objects.new('d', me); bpy.context.scene.collection.objects.link(o)
    d = o.modifiers.new('d', 'DECIMATE'); d.ratio = min(1, n / len(F)); d.use_collapse_triangulate = True
    m = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); m.calc_loop_triangles()
    return np.array([v.co[:] for v in m.vertices]), np.array([t.vertices[:] for t in m.loop_triangles])


def body(c, tris):
    """one half of the body, as [positions, normals, uvs, triangles]"""
    h = .0125
    g = [np.arange(-2.5, 2.5, h), np.arange(-h, 1.06, h), np.arange(c.floor - .03, c.high - .02, h)]
    f = c.f(*np.meshgrid(*g, indexing='ij')).astype('f4')
    V, F, _, _ = marching_cubes(f, 0, spacing=(h, h, h)); V = V + [a[0] for a in g]
    m = V[F].mean(1)
    F = F[(m[:, 1] > 0) & (c.well(*m.T) > .004)]      # the near half, without the insides of the arches
    V, F = decimate(V, F, tris)
    keep = np.unique(F); V = V[keep]; F = np.searchsorted(keep, F)
    a, b, d = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    if (np.cross(b - a, d - a) * c.normal((a + b + d) / 3)[0]).sum(1).mean() < 0: F = F[:, ::-1]
    # back onto the true curves: the arches' edges on their circles, the middle on the middle
    e = np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]), 1); e, k = np.unique(e, axis=0, return_counts=True); edge = np.unique(e[k == 1])
    mid = edge[V[edge, 1] < .03]; rim = edge[V[edge, 1] >= .03]
    V = c.onto(V)
    ax = np.array(c.axles)[np.abs(V[rim, 0][:, None] - np.array(c.axles)).argmin(1)]
    for _ in range(4):
        r = V[rim][:, [0, 2]] - np.stack([ax, np.full(len(ax), c.wheel)], 1); V[rim[:, None], [0, 2]] = np.stack([ax, np.full(len(ax), c.wheel)], 1) + norm(r) * c.arch
        q = V[rim]; V[rim, 1] -= c.body(*q.T) / .95 * (q[:, 2] > c.floor + .05)
    V[mid, 1] = 0
    V[:, 2] = np.maximum(V[:, 2], c.floor)
    N, _ = c.normal(V)
    # which drawing each triangle takes its picture from
    fn = norm(np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])); m = V[F].mean(1)
    low = m[:, 2] < c.belt - .02
    score = np.stack([np.abs(fn[:, 1]), fn[:, 2] * 1.05, np.where(low & (m[:, 0] > 1.2), fn[:, 0], -1), np.where((m[:, 2] < (9 if c.inset < .05 else c.belt + .1)) & (m[:, 0] < -1.4), -fn[:, 0], -1)], 1)
    pick = score.argmax(1); under = fn[:, 2] < -.75
    out = []
    for i, name in enumerate(('side', 'top', 'front', 'rear')):
        T = F[(pick == i) & ~under]; u = np.unique(T); out.append((V[u], N[u], uv_of(c, name, V[u]), np.searchsorted(u, T)))
    T = F[under]; u = np.unique(T); out.append((V[u], N[u], swatch('black', len(u)), np.searchsorted(u, T)))
    return out


def swatch(name, n):
    x, y = SW[name]; return np.tile([(x + 12) / S, (y + 12) / S], (n, 1))


def lathe(prof, seg, sw, arc=(0, 2 * np.pi), flat=False):
    """rows of (radius, y) turned round the axle; normals smooth along the rows unless flat"""
    p = np.array(prof, float); t = np.linspace(*arc, seg + 1); out = []
    d = np.diff(p, axis=0); n = norm(np.stack([d[:, 1], -d[:, 0]], 1))   # (outwards when the rows run from the inner side of the car to the outer)
    for i in range(len(p) - 1):
        na = nb = n[i]
        if not flat:
            if i and n[i] @ n[i - 1] > .3: na = norm(n[i] + n[i - 1])
            if i < len(n) - 1 and n[i] @ n[i + 1] > .3: nb = norm(n[i] + n[i + 1])
        V = np.concatenate([np.stack([q[0] * np.cos(t), np.full_like(t, q[1]), q[0] * np.sin(t)], 1) for q in p[i:i + 2]])
        N = np.concatenate([np.stack([q[0] * np.cos(t), np.full_like(t, q[1]), q[0] * np.sin(t)], 1) for q in (na, nb)])
        k = np.arange(seg); m = seg + 1
        T = np.concatenate([np.stack([k, k + 1, k + m], 1), np.stack([k + 1, k + 1 + m, k + m], 1)])
        out.append(face((V, N, swatch(sw, len(V)), T)))
    return out


def face(m):   # turns triangles to agree with the normals
    V, N, U, T = m
    g = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]); w = (g * N[T].mean(1)).sum(1) < 0
    T = T.copy(); T[w] = T[w][:, ::-1]; return V, N, U, T


def quad(a, b, c, d, sw):
    V = np.array([a, b, c, d], float); n = norm(np.cross(V[1] - V[0], V[2] - V[0])); return V, np.tile(n, (4, 1)), swatch(sw, 4), np.array([[0, 1, 2], [0, 2, 3]])


def up(m):   # turns a flat face to look outwards (+y)
    V, N, U, T = m; return m if N[0][1] > 0 else (V, -N, U, T[:, ::-1])


def wheel(R, seg, style):
    """a wheel round y (its face at y = 0.11): tyre, rim, brake disc and alloy spokes"""
    r = R * .68; far = seg < 16   # (a plainer one for the cars further away)
    if far:
        out = lathe([(R - .02, -.11), (R, -.07), (R, .07), (R - .02, .108), (r + .012, .106)], seg, 'tyre')
        out += lathe([(r + .013, .104), (r - .010, .100), (r - .022, -.03)], seg, 'rim') + lathe([(r - .02, -.03), (.0, -.028)], seg, 'black')
    else:
        out = lathe([(r + .012, -.10), (R - .035, -.112), (R - .008, -.095), (R, -.065), (R, .065), (R - .008, .095), (R - .035, .112), (r + .012, .106)], seg, 'tyre')
        out += lathe([(r + .013, .104), (r + .002, .110), (r - .010, .100), (r - .016, .06), (r - .022, -.03)], seg, 'rim')   # (seen from the axle's side)
        out += lathe([(r - .02, -.03), (.0, -.028)], seg, 'black') + lathe([(R * .47, .0), (.06, .0)], max(10, seg // 2), 'disc')
    n = {'five': 5, 'ten': 10, 'twin': 14, 'six': 6, 'steel': 8}[style]
    for i in range(n):
        a = 2 * np.pi * (i + (.18 * (-1) ** i if style == 'twin' else 0)) / n
        w0, w1 = {'five': (.040, .062), 'ten': (.017, .020), 'twin': (.013, .013), 'six': (.030, .048), 'steel': (.024, .066)}[style]
        rad, tan = np.array([np.cos(a), 0, np.sin(a)]), np.array([-np.sin(a), 0, np.cos(a)]); Y = np.array([0, 1., 0])
        k = [(.030, .070, w0), (r * .6, .078, (w0 + w1) / 2), (r - .008, .098, w1)]
        if far: out.append(up(quad(*[rad * q + Y * y + tan * t for q, y, t in ((.03, .07, -w0), (r - .008, .098, -w1), (r - .008, .098, w1), (.03, .07, w0))], 'rim'))); continue
        for (r0, y0, a0), (r1, y1, a1) in zip(k, k[1:]):
            p = lambda q, y, s: rad * q + Y * y + tan * s
            for m in (quad(p(r0, y0, -a0), p(r1, y1, -a1), p(r1, y1, a1), p(r0, y0, a0), 'rim'),
                      quad(p(r0, y0, a0), p(r1, y1, a1), p(r1, y1 - .045, a1 + .006), p(r0, y0 - .045, a0 + .006), 'dark'),
                      quad(p(r0, y0, -a0), p(r1, y1, -a1), p(r1, y1 - .045, -a1 - .006), p(r0, y0 - .045, -a0 - .006), 'dark')):
                V, N, U, T = m; mid = V.mean(0); away = Y if abs(N[0][1]) > .6 else (mid - rad * (mid @ rad)) * [1, 0, 1]
                out.append(face((V, N * (np.sign(N[0] @ away) or 1), U, T)))
    out += lathe([(.046, .066), (.034, .079), (0, .080)], 6 if far else 12, 'rim')
    return out


def box(at, half, sw, r=.02, turn=0, k=3):
    """a rounded box (mirrors, plates), k x k faces a side with soft normals"""
    V, N, T = [], [], []; g = np.linspace(-1, 1, k + 1)
    for ax in range(3):
        for s in (-1, 1):
            o = len(V); a, b = [i for i in range(3) if i != ax]
            for i in g:
                for j in g:
                    p = np.zeros(3); p[ax], p[a], p[b] = s, i, j; V.append(p)
            for i in range(k):
                for j in range(k): q = o + i * (k + 1) + j; T += [[q, q + 1, q + k + 1], [q + 1, q + k + 2, q + k + 1]]
    V = np.array(V); half = np.array(half); core = np.maximum(half - r, 0); q = np.clip(V * half * 1.0, -core, core); d = V * half - q; N = norm(np.where(np.abs(d).sum(1, keepdims=True) > 1e-6, d, V)); V = q + N * r
    ca, sa = np.cos(turn), np.sin(turn); M = np.array([[ca, -sa, 0], [sa, ca, 0], [0, 0, 1]])
    return face((V @ M.T + at, N @ M.T, swatch(sw, len(V)), np.array(T)))


def mirror(ms): return [(v * [1, -1, 1], n * [1, -1, 1], u, t[:, ::-1]) for v, n, u, t in ms]


def join(ms):
    V, N, U, T, o = [], [], [], [], 0
    for v, n, u, t in ms: V.append(v); N.append(n); U.append(u); T.append(t + o); o += len(v)
    V, N, U, T = map(np.concatenate, (V, N, U, T))
    k = np.unique(np.round(np.concatenate([V * 2000, norm(N) * 60, U * 4096], 1)), axis=0, return_index=True, return_inverse=True)
    T = k[2].ravel()[T]; T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]
    return V[k[1]], norm(N[k[1]]), U[k[1]], T


def car(c, tris, seg):
    half = body(c, tris); far = seg < 16; bk = 1 if far else 3   # (the plainer one)
    out = half + mirror(half)
    side = []
    # the arches' insides
    for ax in c.axles:
        m = 8 if far else 16; t = np.linspace(-.45, np.pi + .45, m + 1); x = ax + c.arch * np.cos(t); z = np.maximum(c.wheel + c.arch * np.sin(t), c.floor)
        P = np.stack([x, np.full_like(x, .8), z], 1)
        for _ in range(6): P[:, 1] -= c.body(*P.T)
        P[:, 1] -= .003; Q = P * [1, 0, 1] + [0, .5, 0]; n = norm(np.stack([ax - x, 0 * x, c.wheel - z], 1)); k = np.arange(m)
        side.append(face((np.concatenate([P, Q]), np.concatenate([n, n]), swatch('black', 2 * m + 2), np.concatenate([np.stack([k, k + 1, k + m + 1], 1), np.stack([k + 1, k + m + 2, k + m + 1], 1)]))))
        side.append(face((np.concatenate([Q, [[ax, .5, c.wheel]]]), np.tile([0, 1., 0], (m + 2, 1)), swatch('black', m + 2), np.stack([k, k + 1, np.full(m, m + 1)], 1))))
        y = c.wide(np.array(ax + c.arch), np.array(c.wheel)) - .125
        side += [(v + [ax, y, c.wheel], n_, u, t_) for v, n_, u, t_ in wheel(c.wheel, seg, c.rims)]
    # door mirrors, on short arms
    mx, mz = c.mirror; my = float(c.glass_wide(np.array(mx), np.array(mz)))
    side.append(box([mx + .01, my + .155, mz + .015], [.052, .105, .068], 'paint', .045, -.12, k=2 if far else 3)); side.append(box([mx + .02, my + .04, mz - .035], [.028, .07, .016], 'black', .014, k=bk))
    side.append(quad(*[np.array([mx - .046, my + .155, mz + .015]) + q for q in ([0, -.08, -.045], [0, -.08, .045], [.0, .08, .045], [.0, .08, -.045])], 'glass'))
    out += side + mirror(side)
    # number plates and the aerial
    for s, z in ((1, c.plate_f), (-1, c.plate_r)):
        x = float(c.nose(z)) + .004 if s > 0 else float(c.tail(z)) - .004
        while c.body(np.array(x), np.array(.0), np.array(z)) < .004: x += .002 * s
        l, t, w, h = PLATE; m = quad([x, -.26 * s, z - .056], [x, .26 * s, z - .056], [x, .26 * s, z + .056], [x, -.26 * s, z + .056], 'black')
        out.append((m[0], m[1], np.array([[l + 1, t + h - 1], [l + w - 1, t + h - 1], [l + w - 1, t + 1], [l + 1, t + 1]]) / S, m[3]))
        out.append(box([x - .012 * s, 0, z], [.011, .268, .064], 'black', .008, k=bk))
    fx = c.fin; fz = float(c.roof(fx)); fin = np.array([[fx + .09, 0, fz - .012], [fx - .07, 0, fz + .055], [fx - .10, 0, fz - .012]])
    for s in (1, -1): f = fin + [[0, 0, 0], [0, 0, 0], [0, s * .02, 0]]; n = np.tile(norm(np.array([.2, s * 1., .3])), (3, 1)); out.append(face((f, n, swatch('paint', 3), np.array([[0, 1, 2]]))))
    return join(out)


# ---------------------------------------------------------------- the pictures
SS = 2   # drawn at twice the size
def where(c, chart):
    """the point of the body each pixel of a drawing shows (traced at a quarter of the size: it's smooth)"""
    l, t, w, h, a0, a1, b0, b1 = charts(c)[chart]; k = 2; W, H = w // k, h // k
    a = a0 + (np.arange(W) + .5) / W * (a1 - a0); b = b1 - (np.arange(H) + .5) / H * (b1 - b0); A, B = [q.ravel() for q in np.meshgrid(a, b)]
    if chart == 'side': P, d = np.stack([A, np.full_like(A, 1.1), B], 1), np.array([0, -1., 0])
    elif chart == 'top': P, d = np.stack([A, B, np.full_like(A, c.high + .06)], 1), np.array([0, 0, -1.])
    else: s = 1 if chart == 'front' else -1; P, d = np.stack([np.full_like(A, 2.5 * s), A, B], 1), np.array([-s, 0, 0.])
    go = np.arange(len(P)); hit = np.zeros(len(P), bool); far = np.zeros(len(P))
    for _ in range(160):
        v = c.body(*P[go].T); done = v < .001; hit[go[done]] = True; go, v = go[~done], v[~done]; st = np.maximum(v * .75, .0015); P[go] += d * st[:, None]; far[go] += st; go = go[far[go] < (3.3 if chart in ('front', 'rear') else 1.6)]
        if not len(go): break
    i = ndimage.distance_transform_edt(~hit.reshape(H, W), return_distances=False, return_indices=True); P = P.reshape(H, W, 3)[tuple(i)]
    P[..., 0 if chart in ('side', 'top') else 1] = A.reshape(H, W)   # (the pixels past the outline carry on its edge)
    N, _ = c.normal(P.reshape(-1, 3)); N = N.reshape(H, W, 3)
    up = lambda q: np.stack([ndimage.zoom(q[..., j], k * SS, order=1, mode='nearest', grid_mode=True) for j in range(3)], -1)
    return up(P), norm(up(N))


def paint(c, P, N, px):
    """colour (paint is white here, tinted in the game), paint mask, roughness and glow of each point"""
    x, y, z = P[..., 0], np.abs(P[..., 1]), P[..., 2]; nx, ny, nz = N[..., 0], np.abs(N[..., 1]), N[..., 2]
    sh = x.shape; col = np.ones(sh + (3,)); mask = np.ones(sh); rough = np.full(sh, .30); glow = np.zeros(sh)
    aa = lambda d: np.clip(d / px + .5, 0, 1)                      # d: metres inside an edge
    allof = lambda *d: np.minimum.reduce(np.broadcast_arrays(*d))
    def put(d, rgb, r, m=0., g=0.):
        k = aa(d); col[:] = col * (1 - k[..., None]) + np.array(rgb) * k[..., None]
        for t, v in ((mask, m), (rough, r), (glow, g)): t[:] = t * (1 - k) + v * k
    def gap(d, w=.0032):                                           # a panel gap: a dark line in a soft dip
        d = np.abs(d); k = aa(w - d) * .92; s = 1 - .22 * np.exp(-(d / .012) ** 2); col[:] *= ((1 - k) * s)[..., None]
    seg = lambda v, a, b: np.minimum(v - a, b - v)                 # inside a..b
    cap = lambda ax, az, bx, bz, r, u=x: r - np.hypot(u - np.clip(u, min(ax, bx), max(ax, bx)), z - (az + (np.clip(u, min(ax, bx), max(ax, bx)) - ax) / (bx - ax + 1e-9) * (bz - az)))
    f, r = c.axles; B = c.belt; k = c.wheel / .335
    df, dr = np.hypot(x - f, z - c.wheel), np.hypot(x - r, z - c.wheel); sidey = aa((ny - .45) * .05)
    cabin = c.glass_wide(x, z)
    nose = c.nose(z) - x; tail = x - c.tail(z)                     # how far back from the nose, forward from the tail
    # shade: the arches and the sills see less sky
    col *= (1 - .35 * np.exp(-np.maximum(z - c.floor, 0) / .10))[..., None]
    # doors, wings, bumpers
    sill = c.floor + .11
    door1 = x - (c.door + .05 * np.cos((z - .6) * 4) - .02); door2 = x - (c.pillar + .03 * (B - z)); door3 = allof(x - (c.rear_door - .28 * (z - B + .1)), dr - c.arch - .075) if c.rear_door else door2
    up = B + .015 - z
    lines = np.where(sidey > .5, 1., 0) * (z < B + .02)
    for d in (door1, door2, door3): gap(np.where((z > sill) & (lines > 0), d, 9))
    gap(np.where((lines > 0) & (door1 < 0) & (door3 > 0), z - sill, 9))
    gap(np.where((lines > 0) & (z > .50 * k) & (z < c.lamp - .05) & (df > c.arch), x - f - c.arch - .10, 9)); gap(np.where((lines > 0) & (x > f) & (x < f + c.arch + .10) & (df > c.arch), z - .52 * k, 9))
    gap(np.where((lines > 0) & (z > .55 * k) & (z < c.tail_lamp - .05) & (x < r - .3), x - r + c.arch + .13, 9))
    if c.split: gap(np.where((ny > .45) & (z > sill) & (z < B + .05), x - c.split, 9), .006)      # between a pickup's cab and its bed
    gap(np.where(lines > 0, np.hypot(np.maximum(np.abs(x - r + .26) - .05, 0), np.maximum(np.abs(z - B + .145) - .04, 0)) - .022, 9), .0025)
    # door handles: a hollow, and a painted bar across it
    for hx in [c.pillar + .20] + ([c.rear_door + .30] if c.rear_door else []):
        e = (np.hypot((x - hx) / .085, (z - B + .135) / .030)); col *= (1 - .55 * sidey * np.clip(1.15 - e, 0, 1))[..., None]
        put(np.where(sidey > .5, cap(hx - .095, B - .130, hx + .095, B - .134, .0125), -9), (1.15, 1.15, 1.15), .25, 1)
    # bonnet, boot and roof
    top = nz > .55; bow = .17 * (y / .7) ** 2
    on = top & (z < B + .06)
    edge = c.half * c.plan(x) * .80 - y
    hood = allof(edge + .02 * (x - 1), nose - .075, x - c.cowl - .035 + bow * 1.05)
    gap(np.where((x > c.cowl - .2) & (z < B + .06) & (z > c.lamp + .03) & (ny < .93), hood, 9))
    if c.boot: gap(np.where((x < -1.2) & (z < B + .14) & (nz > .3), allof(edge - .03, 9), 9))
    # glass. The screens: on the cabin's front and back, inside its pillars
    roofz = c.roof(x); slope = (c.roof(x + .02) - c.roof(x - .02)) / .04
    isup = c.upper(*P.reshape(-1, 3).T).reshape(sh) < c.lower(*P.reshape(-1, 3).T).reshape(sh) + .01
    inner = (cabin - y)
    v = (y / .7) ** 2
    scr = allof(inner - .075, z - (c.cowl_z + .035 - .02 * v), c.screen_top - .035 * v - z, x - c.mid); put(np.where(isup & (ny < .9), scr + .022, -9), (.012, .012, .014), .10); put(np.where(isup & (ny < .9), scr, -9), (.010, .013, .016), .03)
    put(np.where((~isup | (z < c.cowl_z + .035)) & (z < B + .05), allof(x - c.cowl + .12, c.cowl + .045 - x - bow * 1.05, cabin + .02 - y), -9), (.02, .02, .022), .55)
    back = allof(inner - .085, z - c.back_low, c.back_top - .03 * v - z, c.mid - x); put(np.where(isup & (ny < .9), back + .020, -9), (.012, .012, .014), .10); put(np.where(isup & (ny < .9), back, -9), (.010, .013, .016), .03)
    if c.glass_roof: put(np.where(isup & (nz > .8), allof(.50 - y, x - c.glass_roof[0], c.glass_roof[1] - x), -9), (.008, .010, .013), .04)
    if c.two_tone: put(np.where(isup & (ny < .93), allof(z - c.belt - .30, z - c.roof(x) + .075), -9), (.010, .010, .012), .06)
    if c.cover: put(np.where(z > c.deck(x) - .10, allof(x - c.cover[0], c.cover[1] - x, .74 - y), -9), (.016, .016, .018), .55); gap(np.where(top & (y < .74) & (x < c.cover[1]), np.abs(((x - c.cover[0]) / .37) % 1 - .5) * .37 - .182, 9), .006)
    # side windows: under the roof's line, over the belt, back to the last pillar
    bl = B + .022 + .012 * (f - x) / 3
    win = allof(z - bl, c.roof(x) - .088 - z, x - c.last - (.35 * (z - B) if c.split is None else -.40 * (z - B)), c.win_top - z)
    w_side = isup & (ny > .55)
    put(np.where(w_side, win + .016, -9), (.02, .02, .022), .22); put(np.where(w_side, win, -9), (.009, .012, .015), .03)
    put(np.where(w_side, allof(win + .016, bl - z - .004), -9), (.62, .63, .66), .18)      # a bright strip along the belt
    for p, w in [(c.pillar - .01, .042), (c.door - .16, .016)] + ([(c.quarter, .016)] if c.quarter else []): put(np.where(w_side, allof(win, w - np.abs(x - p + .08 * (z - B))), -9), (.012, .012, .013), .15)
    # what little shows of the seats
    for sx in [c.pillar + .22] + ([c.quarter + .16] if c.quarter else []):
        e = np.hypot((x - sx + .1 * (z - B)) / .10, (z - B - .13) / .13); col += (.012 * np.clip(1.4 - e * 1.4, 0, 1) * (w_side & (win > .01)))[..., None]
    # the front: grille, intakes, lamps
    front = (nose < .55) & (x > f) & (z < B)
    F = lambda d: np.where(front, d, -9)
    slat = .5 + .5 * np.sign(np.sin(z * 2 * np.pi / .034))
    low = allof(c.intake[1] - z, z - c.intake[0], c.intake[2] - y - .35 * (c.intake[1] - z)); put(F(allof(low + .010, .4 - nose)), (.03, .03, .032), .35); put(F(allof(low, .4 - nose)), (.006, .006, .007), .7); col += (.022 * slat * F(low).clip(0, .004) / .004 * (nose < .4))[..., None]
    vent = allof(c.intake[1] + .02 - z, z - c.intake[0] - .02, y - .60 - .20 * (z - c.intake[0]), .30 - nose, .80 - y); put(F(vent), (.008, .008, .009), .6)
    if c.grille:
        g0, g1, gw = c.grille; g = allof(g1 - z, z - g0, gw - y - .5 * np.abs(z - g1)); put(F(g + .012), (.55, .56, .58), .2); put(F(g), (.008, .008, .009), .5)
        mesh = (np.abs(np.sin((y + z) * 2 * np.pi / .05)) < .22) | (np.abs(np.sin((y - z) * 2 * np.pi / .05)) < .22); col += (.05 * mesh * (F(g) > .002))[..., None]
    L = c.lamp; reach = c.lamp_back
    lens = allof(L + .040 + .10 * (y - .8) - z, z - (L - .045 - .045 * np.clip((y - c.lamp_in) / .3, 0, 1)), y - c.lamp_in + .9 * (z - L) * -1 * .5, reach - nose - .9 * (L + .05 - z))
    put(F(lens + .008), (.01, .01, .011), .3); put(F(lens), (.030, .032, .036), .04)
    for ly in (c.lamp_in + .13, c.lamp_in + .225):
        e = np.maximum(np.abs(y - ly) - .022, np.abs(z - L + .016) - .012); put(F(np.minimum(.012 - e, lens)), (.45, .47, .5), .08); put(F(np.minimum(.004 - e, lens)), (.93, .96, 1.), .05, 0, .55)
    put(F(np.minimum(.0085 - np.abs(z - (L + .024 + .10 * (y - .8))), lens - .004)), (.92, .96, 1.), .1, 0, 1.)
    if c.bar: put(F(np.minimum(.006 - np.abs(z - (L + .024 + .10 * (y - .8))), c.lamp_in + .05 - y)), (.92, .96, 1.), .1, 0, .8)
    put(F(np.where(nose < .3, .034 - np.hypot(y, (z - c.badge)), -9)), (.75, .76, .78), .12); put(F(np.where(nose < .3, .012 - np.abs(np.hypot(y, (z - c.badge)) - .018), -9)), (.05, .05, .055), .3)
    # the back: lamps, bumper
    rearp = (tail < .55) & (x < r)
    R = lambda d: np.where(rearp, d, -9)
    T = c.tail_lamp; t_in = c.tail_in
    tl = allof(T + .042 - z, z - (T - .042 - .02 * np.clip((y - t_in) / .3, 0, 1)), y - t_in - .4 * (z - T), c.tail_back - tail - .8 * np.abs(z - T))
    put(R(tl + .006), (.01, .01, .011), .3); put(R(tl), (.16, .004, .006), .06, 0, .10)
    put(R(np.minimum(.0075 - np.abs(z - T - .018), tl - .008)), (1., .05, .04), .1, 0, 1.); put(R(np.minimum(.0055 - np.abs(z - T + .020), tl - .02)), (1., .05, .04), .1, 0, .6)
    put(R(allof(.011 - np.abs(z - T - .018), t_in + .02 - y)), (.25, .008, .01), .08, 0, .35)
    gap(np.where(rearp & (tail < .25), z - (T - .30 if c.boot else c.floor + .33), 9)); gap(np.where(rearp & (tail < .25) & (z > (T - .30 if c.boot else c.floor + .33)) & (z < T - .04 if c.boot else z < T + .3), y - .70, 9))
    put(R(allof(c.floor + .15 - z, .62 - y + .3 * (z - c.floor))), (.018, .018, .02), .5); put(R(np.where(tail < .3, cap(.60, c.floor + .19, .76, c.floor + .195, .012, y), -9)), (.35, .01, .01), .15, 0, .12)
    put(R(np.where(tail < .3, allof(.30 - y, .085 - np.abs(z - c.plate_r)), -9)), (.02, .02, .022), .45)
    # black plastic along the bottom, round the arches (SUV)
    hem = c.floor + c.clad - z; ring = c.arch + (.062 if c.clad > .1 else .010) - np.minimum(df, dr); put(np.where(nz < .6, hem, -9), (.022, .022, .024), .6); put(np.where((ny > .3) & (z < B - .05), ring, -9), (.020, .020, .022), .6)
    return col, mask, rough, glow


def srgb(v): v = np.clip(v, 0, 1); return np.where(v <= .0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - .055)


def pictures(c):
    A = np.zeros((S, S, 3)); M = np.zeros((S, S, 3)); M[..., 1] = .6
    for ch, at in charts(c).items():
        l, t, w, h, a0, a1, b0, b1 = at; P, N = where(c, ch); q = paint(c, P, N, (a1 - a0) / w / SS)
        dn = lambda a: a.reshape(h, SS, w, SS, -1).mean((1, 3))
        # the picture holds everything but the paint; how light the paint is goes in the mask (x 0.8: some of it is over 1)
        A[t:t + h, l:l + w] = dn(q[0] * (1 - q[1][..., None])); M[t:t + h, l:l + w] = np.concatenate([dn(q[0].mean(-1) * q[1] * .8), dn(q[2]), dn(q[3])], -1)
    for n, (rgb, m, r, g) in dict(tyre=((.016, .016, .017), 0, .85, 0), rim=((.15, .155, .165), 0, .20, 0), dark=((.03, .03, .033), 0, .4, 0), disc=((.12, .12, .125), 0, .35, 0), black=((.008, .008, .009), 0, .8, 0),
                                  paint=((0, 0, 0), .8, .30, 0), glass=((.02, .025, .03), 0, .03, 0), lens=((.9, .95, 1), 0, .1, 1)).items():
        u, v = SW[n]; A[v - 2:v + 28, u - 2:u + 28] = rgb; M[v - 2:v + 28, u - 2:u + 28] = m, r, g
    l, t, w, h = PLATE; im = Image.new('RGB', (w * 4, h * 4), (222, 224, 226)); d = ImageDraw.Draw(im); d.rectangle((0, 0, 26 * 4, h * 4), fill=(24, 60, 150)); d.rounded_rectangle((5, 5, w * 4 - 6, h * 4 - 6), 20, outline=(20, 20, 24), width=7)
    ft = ImageFont.load_default(150); d.text((w * 2 + 50, h * 2), c.number, font=ft, fill=(16, 16, 20), anchor='mm', stroke_width=5, stroke_fill=(16, 16, 20)); p = np.asarray(im.resize((w, h), Image.LANCZOS)) / 255.
    A[t:t + h, l:l + w] = p ** 2.2 * .8; M[t:t + h, l:l + w] = 0, .4, 0
    for s, k in (('', 1), ('_small', 2)):   # (half the size for Smooth and Balanced)
        a, m = [q.reshape(S // k, k, S // k, k, 3).mean((1, 3)) for q in (A, M)]
        Image.fromarray((srgb(a) * 255 + .5).astype('u1')).save(os.path.join(OUT, f'{c.name}{s}.jpg'), quality=86, subsampling=0)
        Image.fromarray((np.clip(m, 0, 1) * 255 + .5).astype('u1')).save(os.path.join(OUT, f'{c.name}_mat{s}.png'), optimize=True)


# ---------------------------------------------------------------- the file
def glb(path, meshes):
    """{name: (positions, normals, uvs, triangles)}, turned to three.js's axes (x along the car, y up)"""
    buf = b''; views, acc, nodes, ms = [], [], [], []
    def add(a, typ, comp, target, normd=False, **k):
        nonlocal buf
        raw = a.tobytes(); views.append(dict(buffer=0, byteOffset=len(buf), byteLength=len(raw), target=target, **({'byteStride': a.strides[0]} if target == 34962 else {})))
        buf += raw + b'\0' * (-len(raw) % 4); acc.append(dict(bufferView=len(views) - 1, componentType=comp, count=len(a) if a.ndim > 1 else a.size, type=typ, **({'normalized': True} if normd else {}), **k)); return len(acc) - 1
    for name, (V, N, U, T) in meshes.items():
        V = np.stack([V[:, 0], V[:, 2], -V[:, 1]], 1); N = np.stack([N[:, 0], N[:, 2], -N[:, 1]], 1); q = 2.6
        v = np.zeros((len(V), 4), 'i2'); v[:, :3] = np.round(V / q * 32767); n = np.zeros((len(V), 4), 'i1'); n[:, :3] = np.round(N * 127); u = np.round(np.clip(U, 0, 1) * 65535).astype('u2')
        i = T.astype('u2').ravel(); assert len(V) < 65536
        a = dict(POSITION=add(v, 'VEC3', 5122, 34962, True, min=v[:, :3].min(0).tolist(), max=v[:, :3].max(0).tolist()), NORMAL=add(n, 'VEC3', 5120, 34962, True), TEXCOORD_0=add(u, 'VEC2', 5123, 34962, True))
        ms.append(dict(name=name, primitives=[dict(attributes=a, indices=add(i, 'SCALAR', 5123, 34963))])); nodes.append(dict(name=name, mesh=len(ms) - 1, scale=[q] * 3))
    j = dict(asset=dict(version='2.0', generator='tools/cars'), extensionsUsed=['KHR_mesh_quantization'], extensionsRequired=['KHR_mesh_quantization'], scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes, meshes=ms, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(buf))])
    js = json.dumps(j, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
    open(path, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(buf)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(buf), 0x004E4942) + buf)


def work(job):
    kind, i = job; c = CARS[i]
    if kind == 'pic': pictures(c); return None
    m = car(c, 2300, 22) if kind == 'near' else car(c, 520, 10); print(c.name, kind, len(m[0]), 'points', len(m[3]), 'triangles', flush=True); return m


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    only = sys.argv[1:] or ['near', 'far', 'pic']
    jobs = [(k, i) for k in only for i in range(len(CARS))]
    with Pool(4, maxtasksperchild=1) as p: done = p.map(work, jobs, chunksize=1)
    if 'near' in only: glb(os.path.join(OUT, 'cars.glb'), {CARS[i].name + ('' if k == 'near' else '_far'): m for (k, i), m in zip(jobs, done) if m})
