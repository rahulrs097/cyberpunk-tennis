# The Philosopher's body in the game's rest pose: metres, y up, facing +z, his left is +x
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
import numpy as np, human as H
DET = {'nose/nose-greek-incr': .55, 'nose/nose-scale-vert-incr': .35, 'cheek/l-cheek-bones-incr': .6, 'cheek/r-cheek-bones-incr': .6, 'chin/chin-width-incr': .4,
       'head/head-rectangular': .45, 'eyebrows/eyebrows-trans-forward': .8, 'forehead/forehead-temple-decr': .3, 'cheek/l-cheek-volume-decr': .4, 'cheek/r-cheek-volume-decr': .4}
v0 = H.body(age=.78, muscle=1.0, weight=.46, height=.5, ideal=.75, detail=DET)
NB = 13380
B = H.bones(v0); W = H.weights()
GROUP = {}
for n in B:
    s = n[-2:] if n[-2:] in ('.L', '.R') else ''; b = n[:-2] if s else n
    if b in ('root', 'pelvis', 'spine05'): g = 'pelvis'
    elif b in ('spine04', 'spine03'): g = 'spine'
    elif b in ('spine02', 'spine01', 'breast', 'clavicle', 'shoulder01'): g = 'chest'
    elif b.startswith('neck'): g = 'neck'
    elif b == 'upperarm01': g = 'armA' + s
    elif b == 'upperarm02': g = 'armB' + s
    elif b == 'lowerarm01': g = 'foreA' + s
    elif b == 'lowerarm02': g = 'foreB' + s
    elif b == 'wrist' or b.startswith('metacarpal') or b.startswith('finger'): g = 'hand' + s
    elif b.startswith('upperleg'): g = 'thigh' + s
    elif b.startswith('lowerleg'): g = 'shin' + s
    elif b == 'foot' or b.startswith('toe'): g = 'foot' + s
    else: g = 'head'
    GROUP[n] = g
NAMES = ['pelvis', 'spine', 'chest', 'neck', 'head'] + [a + s for s in ('.L', '.R') for a in ('armA', 'armB', 'foreA', 'foreB', 'hand', 'thigh', 'shin', 'foot')]
IX = {n: i for i, n in enumerate(NAMES)}
# the game's skeleton (js/chars3d.js), standing with straight legs
HIPY = .955; THIGH, SHIN = .44, .42; UARM, FARM = .3, .29
def J(n, end=0): return B[n][1 + end]
k = .0935
hipc = (J('upperleg01.L') + J('upperleg01.R')) / 2
def rotmat(a, b):
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b); c = np.cross(a, b); d = a @ b
    K = np.array([[0, -c[2], c[1]], [c[2], 0, -c[0]], [-c[1], c[0], 0]]); return np.eye(3) + K + K @ K / (1 + d)
def bone(p0, p1, q0, q1, rad):
    """maps the segment p0..p1 (MakeHuman) onto q0..q1, its thickness scaled by rad"""
    d = p1 - p0; L = np.linalg.norm(d); u = d / L; s = np.linalg.norm(q1 - q0) / L
    M = rotmat(d, q1 - q0) @ (rad * np.eye(3) + (s - rad) * np.outer(u, u))
    return M, q0 - M @ p0
T = {}; JN = {}
S = {'.L': np.array([.182, HIPY + .535, -.012]), '.R': np.array([-.182, HIPY + .535, -.012])}
sh = (J('upperarm01.L') + J('upperarm01.R')) / 2
hip = np.array([0, HIPY - .02, 0.])
# torso: hips to shoulders, one stretch; shoulders widened on the way up
sy = (S['.L'][1] - hip[1]) / (sh[1] - hipc[1]); wx = S['.L'][0] / J('upperarm01.L')[0]; px = .1 / J('upperleg01.L')[0]
lean = (sh[2] - hipc[2])
def torso(sx, sz):
    M = np.diag([sx, sy, sz]).astype(float); M[2, 1] = -sz * lean / (sh[1] - hipc[1]) * 0 
    return M, hip - M @ np.array([0, hipc[1], hipc[2]])
T['pelvis'] = torso(px, k * 1.0); T['spine'] = torso((px + wx) / 2 * .97, k * .98); T['chest'] = torso(wx, k * 1.06)
neck0 = J('neck01'); nq = T['chest'][0] @ neck0 + T['chest'][1]
HS = .0935
T['neck'] = (np.eye(3) * HS, nq - HS * neck0)
T['head'] = (np.eye(3) * HS, nq - HS * neck0)
for s in ('.L', '.R'):
    sg = 1 if s == '.L' else -1
    a0, a1, a2 = J('upperarm01' + s), J('lowerarm01' + s), J('wrist' + s)
    ud = a1 - a0; ud /= np.linalg.norm(ud); fd = a2 - a1; fd /= np.linalg.norm(fd)
    q0 = S[s]; q1 = q0 + UARM * ud; q2 = q1 + FARM * fd
    T['armA' + s] = bone(a0, a1, q0, q1, k * 1.2); T['armB' + s] = T['armA' + s]
    T['foreA' + s] = bone(a1, a2, q1, q2, k * 1.14); T['foreB' + s] = T['foreA' + s]
    T['hand' + s] = (np.eye(3) * k * 1.02, q2 - k * 1.02 * a2)
    l0, l1, l2 = J('upperleg01' + s), J('lowerleg01' + s), J('foot' + s)
    h0 = np.array([sg * .1, HIPY - .02, 0.]); td = np.array([sg * .06, -1, .02]); td /= np.linalg.norm(td); h1 = h0 + THIGH * td
    sd = np.array([sg * .05, -1, -.03]); sd /= np.linalg.norm(sd); h2 = h1 + SHIN * sd
    T['thigh' + s] = bone(l0, l1, h0, h1, k * .98); T['shin' + s] = bone(l1, l2, h1, h2, k * 1.08)
    R = rotmat(np.array([l2[0] * 0 + J('toe2-1' + s)[0] - l2[0], 0, J('toe2-1' + s)[2] - l2[2]]), np.array([sg * .05, 0, 1.]))
    T['foot' + s] = (R * k, h2 - k * R @ l2)
    JN.update({'arm' + s: q0, 'elbow' + s: q1, 'wrist' + s: q2, 'hip' + s: h0, 'knee' + s: h1, 'ankle' + s: h2})
JN['neck'] = nq; JN['head'] = T['head'][0] @ J('head') + T['head'][1]; JN['hips'] = np.array([0, HIPY, 0.]); JN['spine'] = T['spine'][0] @ J('spine04') + T['spine'][1]; JN['chest'] = T['spine'][0] @ J('spine02') + T['spine'][1]
n = len(v0); WM = np.zeros((n, len(NAMES)))
for i, ws in enumerate(W):
    for b, w in ws: WM[i, IX[GROUP[b]]] += w
WM /= np.maximum(WM.sum(1, keepdims=True), 1e-9)
def pose(TT, vv, wm=None):
    wm = WM if wm is None else wm
    M = np.stack([TT[a][0] for a in NAMES]); t = np.stack([TT[a][1] for a in NAMES])
    return np.einsum('ij,jkl,il->ik', wm, M, vv) + wm @ t
# fingers curl (a grip on the right, relaxed on the left), baked before the pose
def curl(vv, side, amounts, thumb):
    vv = vv.copy(); s = side; par = {n: B[n][0] for n in B}
    kids = {}
    for n in B: kids.setdefault(par[n], []).append(n)
    palm = np.cross(J('finger5-1' + s) - J('wrist' + s), J('finger2-1' + s) - J('wrist' + s)); palm /= np.linalg.norm(palm) * (1 if s == '.L' else -1)
    across = J('finger5-1' + s) - J('finger2-1' + s); across /= np.linalg.norm(across)
    bw = {}
    for i, ws in enumerate(W):
        for b, w in ws:
            if b.startswith('finger') and b.endswith(s): bw.setdefault(i, []).append((b, w))
    G = {}
    for f in range(1, 6):
        A = np.eye(4)
        for j in range(1, 4):
            b = f'finger{f}-{j}{s}'
            ang = (thumb[j - 1] if f == 1 else amounts[j - 1] * (1 + .06 * (f - 3)))
            ax = across if f > 1 else np.cross(J(b, 1) - J(b), palm); ax = ax / np.linalg.norm(ax)
            if f > 1: ax = ax * (1 if np.cross(across, J(b, 1) - J(b)) @ palm > 0 else -1)
            K = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]]); R = np.eye(3) + np.sin(ang) * K + (1 - np.cos(ang)) * K @ K
            X = np.eye(4); X[:3, :3] = R; X[:3, 3] = J(b) - R @ J(b); A = A @ X; G[b] = A.copy()
    for i, l in bw.items():
        p = np.append(vv[i], 1); rest = 1 - sum(w for _, w in l)
        vv[i] = rest * vv[i] + sum(w * (G[b] @ p)[:3] for b, w in l)
    return vv
PALM = {}
def build(curled=True):
    v = v0
    if curled: v = curl(v, '.R', (1.25, 1.5, .95), (.45, .7, .8)); v = curl(v, '.L', (.45, .55, .35), (.1, .2, .2))
    return pose(T, v)
if __name__ == '__main__':
    import stage as St, mhp
    v = build(); f, fu, uv = H.base_faces()
    print('height', v[:NB, 1].min().round(3), v[:NB, 1].max().round(3)); [print(a, b.round(3)) for a, b in JN.items()]
    St.reset(); St.light_studio(); w = lambda p: np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)
    o = St.mesh('b', w(v), f, fu, uv); o.data.materials.append(St.mat('s', tex=mhp.A + 'textures/skin_middleage_caucasian_male_bare.jpg', rough=.5))
    St.shot('b1.png', (.5, -4.2, 1.2), (0, 0, .95), 60, (520, 800)); St.shot('b2.png', (-3.6, -1.6, 1.3), (0, 0, .95), 60, (520, 800)); St.shot('b3.png', (-.9, -1.1, 1.3), (-.35, -.1, 1.15), 60, (560, 800))
