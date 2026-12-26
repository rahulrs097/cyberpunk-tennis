"""Reading 3DTennisDS motion capture (Vicon .c3d, Plug-in Gait, 100 Hz) into
stroke curves: one stroke as the body moves through it, from 0.6 s before
the ball is struck to 0.5 s after, with every player right-handed (a lefty is
mirrored). Positions are metres from the point on the ground under the pelvis,
in the frame of the stroke: rx to the player's right, up, fw the way the
racket head travels at contact (towards the net)."""
import glob, os
import numpy as np
import c3d

RATE = 100
T = np.round(np.arange(-0.6, 0.5001, 0.01), 3)   # s from contact


def load(path):
    with open(path, 'rb') as fh:
        r = c3d.Reader(fh)
        labels = [l.strip().split(':')[-1].strip() for l in r.point_labels]
        P = np.array([p[:, :3] for _, p, _ in r.read_frames()], dtype=float)
    out = {}
    for i, k in enumerate(labels):
        if k in out: continue
        v = P[:, i].copy()
        v[np.all(v == 0, axis=1)] = np.nan   # a marker the cameras lost
        out[k] = v / 1000.0
    return out


def fill(v):
    v = v.copy()
    for k in range(3):
        x = v[:, k]; ok = ~np.isnan(x)
        if ok.sum() >= 2: v[:, k] = np.interp(np.arange(len(x)), np.flatnonzero(ok), x[ok])
    return v


def unit(v): return v / np.linalg.norm(v, axis=-1, keepdims=True)


def shots(root, kind):
    return sorted(glob.glob(os.path.join(root, '**', f'tp*_{kind}_s*.c3d'), recursive=True))


def player(path):
    b = os.path.basename(path)
    return int(b[2:b.index('_')]) if b[2].isdigit() else 0


def stroke(path):
    """One stroke's curves, sampled at T. None if it can't be read."""
    d = load(path)
    g = lambda k: fill(d[k])
    heads = [d[k] for k in ['RH1', 'RH2', 'RH3', 'RH4', 'RH5'] if k in d]
    if len(heads) < 3: return None
    head = fill(np.nanmean(np.stack(heads), axis=0))
    side = lambda s: dict(sh=g(s + 'HUP'), el=g(s + 'HUO'), hand=g(s + 'HNO'), hip=g(s + 'FEP'), kn=g(s + 'FEO'), an=g(s + 'TIO'))
    R, L = side('R'), side('L')
    pel = g('PELO')
    # which hand holds the racket: with one hand on it, the nearer one; with
    # two, the dominant hand is at the butt, further from the head
    dR = np.nanmean(np.linalg.norm(head - R['hand'], axis=1)); dL = np.nanmean(np.linalg.norm(head - L['hand'], axis=1))
    twoH = np.nanmedian(np.linalg.norm(R['hand'] - L['hand'], axis=1)) < 0.3
    lefty = (dL > dR) if twoH else (dL < dR)
    if lefty: R, L = L, R
    v = np.gradient(head, axis=0) * RATE
    spd = np.convolve(np.nan_to_num(np.linalg.norm(v, axis=1)), np.ones(3) / 3, mode='same')
    c = int(np.nanargmax(spd[3:-3]) + 3)   # contact: the racket head at its fastest
    fw = v[c].copy(); fw[2] = 0; fw /= np.linalg.norm(fw)
    up = np.array([0, 0, 1.0]); rx = np.cross(fw, up)
    if lefty: rx = -rx
    o = pel[c].copy(); o[2] = 0
    loc = lambda p: np.stack([(p - o) @ rx, p[:, 2], (p - o) @ fw], axis=1)
    vec = lambda p: np.stack([p @ rx, p[:, 2], p @ fw], axis=1)
    yaw = lambda a, b: np.degrees(np.arctan2(-((b - a) @ fw), (b - a) @ rx))
    # the strings' facing: the plane through the head's markers, kept
    # continuous, pointing the way the head moves at contact
    H = np.stack([fill(d[k]) for k in ['RH1', 'RH2', 'RH3', 'RH4', 'RH5'] if k in d], axis=1)
    nrm = np.array([np.linalg.svd(h - h.mean(0))[2][2] for h in H])
    nl = vec(nrm)
    for i in range(1, len(nl)):
        if np.dot(nl[i], nl[i - 1]) < 0: nl[i] = -nl[i]
    nl *= np.sign(np.dot(nl[c], vec(v)[c])) or 1.0
    P = loc(pel); pg = P.copy(); pg[:, 1] = 0
    rel = lambda p: loc(p) - pg   # from the ground under the pelvis, this frame
    out = dict(lefty=bool(lefty), peak=float(spd[c]), n=len(head), c=c,
               hipYaw=yaw(L['hip'], R['hip']), shYaw=yaw(L['sh'], R['sh']), pel=P[:, 1],
               hand=rel(R['hand']), el=rel(R['el']), sh=rel(R['sh']), head=rel(head),
               lhand=rel(L['hand']), lel=rel(L['el']), lsh=rel(L['sh']),
               ran=rel(R['an']), lan=rel(L['an']), travel=pg,
               nrm=nl, hands=np.linalg.norm(R['hand'] - L['hand'], axis=1), spd=spd)
    out['dir'] = unit(out['head'] - out['hand'])
    x = (np.arange(out['n']) - c) / RATE
    def at(a):
        a = np.asarray(a)
        if a.ndim == 1: return np.interp(T, x, a, left=np.nan, right=np.nan)
        return np.stack([np.interp(T, x, a[:, k], left=np.nan, right=np.nan) for k in range(a.shape[1])], axis=1)
    res = {k: at(v) for k, v in out.items() if isinstance(v, np.ndarray)}
    res.update(lefty=out['lefty'], peak=out['peak'])
    return res


KEYS = ['hipYaw', 'shYaw', 'pel', 'hand', 'el', 'sh', 'head', 'lhand', 'lel', 'lsh', 'ran', 'lan', 'travel', 'nrm', 'hands', 'spd', 'dir']


def players(root, kind, min_peak):
    """Each player's mean stroke (m/s: their racket head's speed at contact,
    so the slow, unsure strokes in the set are left out)."""
    per = {}
    for p in sorted({player(f) for f in shots(root, kind)}):
        ss = []
        for f in shots(root, kind):
            if player(f) != p: continue
            try: s = stroke(f)
            except Exception: continue
            if s and s['peak'] >= min_peak: ss.append(s)
        if not ss: continue
        m = {k: np.nanmean(np.stack([s[k] for s in ss]), axis=0) for k in KEYS}
        m['n'] = len(ss); m['peak'] = float(np.mean([s['peak'] for s in ss]))
        per[p] = m
    return per
