# Merges the parts by material, thins them, bakes soft shading into the vertex colours and writes a small skinned GLB
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
import bpy, numpy as np, json, struct, math
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy.spatial import cKDTree
import stage as St
norm = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-9)
def tri(F): return np.array([[q[0], q[i], q[i + 1]] for q in F for i in range(1, len(q) - 1)])
def vnorm(V, T):
    n = np.zeros_like(V); fn = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    for k in range(3): np.add.at(n, T[:, k], fn)
    # split vertices at uv seams share one normal
    key = np.unique(np.round(V, 5), axis=0, return_inverse=True)[1].ravel(); m = np.zeros((key.max() + 1, 3)); np.add.at(m, key, n); return norm(m[key])
def decimate(V, F, UV, ratio, keepw=None):
    St.reset(); fuv = F; o = St.mesh('d', V, F, F, UV)
    # weld uv seams so nothing opens up
    bpy.context.view_layer.objects.active = o; o.select_set(True)
    if keepw is not None: g = o.vertex_groups.new(name='k'); [g.add([i], float(w), 'REPLACE') for i, w in enumerate(keepw)]
    w = o.modifiers.new('w', 'WELD'); w.merge_threshold = 1e-6
    d = o.modifiers.new('d', 'DECIMATE'); d.ratio = ratio; d.use_collapse_triangulate = True
    if keepw is not None: d.vertex_group = 'k'; d.vertex_group_factor = 1.0; d.invert_vertex_group = True
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()); me = e.to_mesh(); me.calc_loop_triangles()
    P = np.array([x.co[:] for x in me.vertices]); uvl = np.zeros(len(me.loops) * 2); me.uv_layers[0].data.foreach_get('uv', uvl); uvl = uvl.reshape(-1, 2)
    key = {}; vi = []; ui = []; T = []
    for t in me.loop_triangles:
        r = []
        for vx, lp in zip(t.vertices, t.loops):
            k = (vx, round(uvl[lp][0], 4), round(uvl[lp][1], 4))
            if k not in key: key[k] = len(vi); vi.append(P[vx]); ui.append(uvl[lp])
            r.append(key[k])
        T.append(r)
    return np.array(vi), np.array(T), np.array(ui)
def merge(parts, mats, ratio={}, keep=None):
    """[{name, v, n, uv, c, w, t}] one per material group"""
    out = []
    for mat, names in mats.items():
        L = []
        for p in [p for p in parts if p['mat'] in names]:
            T = tri(p['f']); n = vnorm(p['v'], T); V, UV, C, W, NN = p['v'], p['uv'], p['c'], p['w'], n
            r = ratio.get(p['name'], ratio.get(mat, 1))
            if r < 1 and len(T) > 200:
                V2, T, UV = decimate(V, p['f'], UV, r, keep(p) if keep else None); d, i = cKDTree(V).query(V2, k=3); w = 1 / (d + 1e-5); w /= w.sum(1, keepdims=True)
                f = lambda a: (a[i] * w[:, :, None]).sum(1); C, W, NN, V = f(C), f(W), norm(f(n)), V2
            L.append((V, NN, UV, C, W, T))
        o = 0; TT = []
        for x in L: TT.append(x[5] + o); o += len(x[0])
        out.append(dict(name=mat, v=np.concatenate([x[0] for x in L]), n=np.concatenate([x[1] for x in L]), uv=np.concatenate([x[2] for x in L]), c=np.concatenate([x[3] for x in L]), w=np.concatenate([x[4] for x in L]), t=np.concatenate(TT)))
    return out
def ao(meshes, skip=('glow',), rays=40, dist=.35, power=1.0, floor=None):
    V = []; T = []; o = 0
    for m in meshes:
        if m['name'] in skip: continue
        V.append(m['v']); T.append(m['t'] + o); o += len(m['v'])
    b = BVHTree.FromPolygons([Vector(p) for p in np.concatenate(V)], np.concatenate(T).tolist()); rng = np.random.default_rng(1)
    d = norm(rng.normal(size=(rays, 3)))
    for m in meshes:
        if m['name'] in skip: m['ao'] = np.ones(len(m['v'])); continue
        a = np.zeros(len(m['v']))
        for i, (p, n) in enumerate(zip(m['v'], m['n'])):
            s = 0; k = 0
            for q in d:
                c = q @ n; q = q if c > 0 else -q; c = abs(c); k += c; h = b.ray_cast(Vector(p + n * .0025 + q * .001), Vector(q), dist)
                if h[0] is None: s += c
                else: s += c * min(1, h[3] / dist) ** .8 * .9
            a[i] = s / k
        # smoothed over neighbours
        for _ in range(5 if m['name'] == 'cloth' else 2): acc = a.copy(); cnt = np.ones(len(a)); [np.add.at(acc, m['t'][:, x], a[m['t'][:, y]]) or np.add.at(cnt, m['t'][:, x], 1) for x, y in ((0, 1), (1, 2), (2, 0))]; a = acc / cnt
        if m['name'] == 'cloth': a = .45 + .55 * a      # (it lies on the skin: that isn't shade)
        m['ao'] = np.clip(a, 0, 1) ** power
def glb(path, meshes, bones, binds):
    """bones: names; binds: bone -> bind position (no turn). All bones hang off one root."""
    buf = bytearray(); views = []; acc = []
    def put(a, ct, ty, target=None, normd=False, mm=False):
        nonlocal buf
        while len(buf) % 4: buf += b'\0'
        st = a.strides[1] if False else None; vw = dict(buffer=0, byteOffset=len(buf), byteLength=a.nbytes)
        if target: vw['target'] = target
        if target == 34962 and a.ndim > 1 and (a.itemsize * a.shape[1]) % 4 == 0: vw['byteStride'] = a.itemsize * a.shape[1]
        buf += a.tobytes(); views.append(vw); x = dict(bufferView=len(views) - 1, componentType=ct, count=len(a), type=ty)
        if normd: x['normalized'] = True
        if mm: x['min'] = a.min(0).tolist(); x['max'] = a.max(0).tolist()
        acc.append(x); return len(acc) - 1
    allv = np.concatenate([m['v'] for m in meshes]); c0 = (allv.min(0) + allv.max(0)) / 2; sc = float(np.abs(allv - c0).max())
    ibm = np.zeros((len(bones), 16), np.float32)
    for i, b in enumerate(bones): M = np.eye(4); M[:3, :3] *= sc; M[:3, 3] = c0 - np.array(binds[b]); ibm[i] = M.T.ravel()
    G = []
    for m in meshes:
        n = len(m['v']); q = np.zeros((n, 4), np.int16); q[:, :3] = np.round((m['v'] - c0) / sc * 32767); nn = np.zeros((n, 4), np.int8); nn[:, :3] = np.round(m['n'] * 127)
        top = np.argsort(-m['w'], axis=1)[:, :4]; w = np.take_along_axis(m['w'], top, 1); w /= w.sum(1, keepdims=True); wi = np.floor(w * 255).astype(int); wi[:, 0] += 255 - wi.sum(1); top[wi == 0] = 0
        at = dict(POSITION=put(q, 5122, 'VEC3', 34962, True, False), NORMAL=put(nn, 5120, 'VEC3', 34962, True))
        x = acc[at['POSITION']]; x['min'] = q[:, :3].min(0).tolist(); x['max'] = q[:, :3].max(0).tolist()
        if m.get('bare'): pass
        elif m.get('uvq'): at['TEXCOORD_0'] = put(np.round(np.clip(m['uv'], 0, 1) * 65535).astype(np.uint16), 5123, 'VEC2', 34962, True)
        elif m['name'] != 'glow': at['TEXCOORD_0'] = put(m['uv'].astype(np.float32), 5126, 'VEC2', 34962)
        col = np.ones((n, 4)); col[:, :3] = np.clip(m['c'] * m['ao'][:, None], 0, 1); at['COLOR_0'] = None if m.get('bare') else put(np.round(np.sqrt(col) * 255).astype(np.uint8), 5121, 'VEC4', 34962, True)     # stored as square roots: more steps in the darks
        if at['COLOR_0'] is None: del at['COLOR_0']
        at['JOINTS_0'] = put(top.astype(np.uint8), 5121, 'VEC4', 34962); at['WEIGHTS_0'] = put(wi.astype(np.uint8), 5121, 'VEC4', 34962, True)
        t = m['t'].ravel(); G.append(dict(name=m['name'], primitives=[dict(attributes=at, indices=put(t.astype(np.uint16) if n < 65536 else t.astype(np.uint32), 5123 if n < 65536 else 5125, 'SCALAR', 34963))]))
    ib = put(ibm, 5126, 'MAT4')
    nb_ = len(bones); nodes = [dict(name=b.replace('.', ''), translation=[float(x) for x in binds[b]]) for b in bones] + [dict(name='bones', children=list(range(nb_)))] + [dict(name=g['name'], mesh=i, skin=0) for i, g in enumerate(G)]
    js = dict(asset=dict(version='2.0'), extensionsUsed=['KHR_mesh_quantization'], extensionsRequired=['KHR_mesh_quantization'], scene=0, scenes=[dict(nodes=list(range(nb_, len(nodes))))], nodes=nodes, meshes=G, skins=[dict(joints=list(range(nb_)), inverseBindMatrices=ib, skeleton=nb_)], accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(buf))])
    j = json.dumps(js, separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4)
    while len(buf) % 4: buf += b'\0'
    open(path, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(j) + len(buf)) + struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(buf), 0x004E4942) + bytes(buf))
    print(path, len(buf) // 1024, 'KB', {m['name']: (len(m['v']), len(m['t'])) for m in meshes})
