# Builds the MakeHuman body for the Philosopher (numpy only): morphs, fits clothes and hair, joints
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
import numpy as np, itertools
import mhp
_m, _a = mhp.load('targets.pack')
META, BASE = mhp.load('base.pack')
def target(name):
    s, n, k = _m['targets'][name]
    idx = np.cumsum(_a['idx'][s:s+n].astype(np.int64))
    d = np.stack([(np.cumsum(_a[c+'lo'][s:s+n].astype(np.int64) | (_a[c+'hi'][s:s+n].astype(np.int64) << 8)) & 65535).astype(np.uint16).astype(np.int16) for c in 'xyz'], 1)
    return idx, d.astype(np.float64) * k
def targets(): return list(_m['targets'])
def body(age=0.5, muscle=0.8, weight=0.5, height=0.6, ideal=0.6, detail=None):
    """age 0.5 young .. 1 old; the rest 0..1"""
    v = BASE['positions'].reshape(-1, 3).astype(np.float64).copy()
    def add(name, w):
        if abs(w) < 1e-4: return
        i, d = target(name); v[i] += d * w
    old = max(0, (age - 0.5) * 2); ag = {'young': 1 - old, 'old': old}
    def tri(x, lo, mid, hi): return {lo: max(0, 1 - 2*x), mid: 1 - abs(2*x - 1), hi: max(0, 2*x - 1)}
    mu = tri(muscle, 'minmuscle', 'averagemuscle', 'maxmuscle'); we = tri(weight, 'minweight', 'averageweight', 'maxweight')
    for a, wa in ag.items():
        add(f'macrodetails/caucasian-male-{a}', wa)
        for (m, wm), (g, wg) in itertools.product(mu.items(), we.items()):
            w = wa * wm * wg
            add(f'macrodetails/universal-male-{a}-{m}-{g}', w)
            add(f'macrodetails/height/male-{a}-{m}-{g}-' + ('maxheight' if height > .5 else 'minheight'), w * abs(2*height - 1))
            add(f'macrodetails/proportions/male-{a}-{m}-{g}-' + ('idealproportions' if ideal > .5 else 'uncommonproportions'), w * abs(2*ideal - 1))
    for k, w in (detail or {}).items(): add(k, w)
    return v
def fit(v, pack):
    """a proxy's vertices on this body"""
    m, a = mhp.load(pack)
    r = a['refs'].reshape(-1, 3); w = a['weights'].reshape(-1, 3).astype(np.float64); o = a['offsets'].reshape(-1, 3).astype(np.float64)
    sc = np.array([abs(v[i][k] - v[j][k]) / d for k, (i, j, d) in enumerate(m['scale'])])
    p = (v[r] * w[:, :, None]).sum(1) + o * sc
    fs = a['faceSizes']; off = np.concatenate([[0], np.cumsum(fs.astype(np.int64))]).astype(int)
    faces = [a['faceVerts'][off[i]:off[i+1]].tolist() for i in range(len(fs))]
    fuv = [a['faceUVs'][off[i]:off[i+1]].tolist() for i in range(len(fs))]
    return p, faces, fuv, a['uvs'].reshape(-1, 2), a, m
def base_faces(keep_max=13380):
    fv = BASE['faceVerts'].reshape(-1, 4); fu = BASE['faceUVs'].reshape(-1, 4)
    ok = (fv < keep_max).all(1)
    return fv[ok].tolist(), fu[ok].tolist(), BASE['uvs'].reshape(-1, 2)
def joint(v, name): return v[META['joints'][name]].mean(0)
def bones(v): return {b['name']: (b['parent'], joint(v, b['head']), joint(v, b['tail'])) for b in META['bones']}
def weights():
    """(vertex -> [(bone name, w)])"""
    o, b, w = BASE['wOff'], BASE['wBone'], BASE['wVal']; names = [x['name'] for x in META['bones']]
    return [[(names[b[k]], float(w[k])) for k in range(o[i], o[i+1])] for i in range(len(o) - 1)]
if __name__ == '__main__':
    v = body()
    b = bones(v)
    print('height', v[:13380, 1].min(), v[:13380, 1].max())
    for n in sorted(b): print(n, b[n][0], b[n][1].round(2), b[n][2].round(2))
    print({k: [t for t in targets() if t.startswith(k + '/')] for k in ('nose', 'chin', 'cheek', 'forehead', 'eyebrows', 'head')})
