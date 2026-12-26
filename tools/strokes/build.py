#!/usr/bin/env python3
"""The 3D players' strokes (js/strokes.js), from motion capture of real players.

Forehands, two-handed backhands and volleys are the mean of real strokes in
3DTennisDS (https://tennisdb.cs.pollub.pl, Lublin University of Technology),
weighted towards the players whose strokes are most like each character's:
the Philosopher's after Tsitsipas (a big, high, sweeping forehand), the
Octopus's after Medvedev (flat, the hand far back, wrapped round the neck).
The set has no one-handed backhand, slice, serve or smash: those are drawn here by
hand (DRAWN, below) from coaching analyses and the biomechanics literature,
in the same form.

Usage:
  python3 tools/strokes/build.py <folder with the dataset's .c3d files>
needs numpy and c3d (pip install numpy c3d). Writes js/strokes.js.

A stroke is a table of poses every STEP seconds of its own clock tau: 0 is
the moment the ball is struck, negative before. It starts and ends in the
ready position, so the game can begin one as the ball comes and leave it
when the player runs off. Each pose is in the model's frame (three.js: x to
the player's left, y up, z towards the net) and in model units, every arm
vector from its own shoulder, turned with the chest (so a stroke can't swing
the racket through the body as it turns): js/rig3d.js turns them back with
the chest's own turn.
"""
import math, os, sys, warnings
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
warnings.filterwarnings('ignore', category=RuntimeWarning)

STEP = 0.025
T0, T1 = -0.95, 0.8                      # each table runs over this much of its clock
TAU = np.round(np.arange(T0, T1 + 1e-9, STEP), 4)
ARM = 0.575                               # the model's arm, shoulder to the racket in the hand
HIP = 0.83                                # its hips in the ready position
DATA_PEL = 0.90                           # a player's pelvis in the ready position, metres

# the model's shoulders, from the point under its hips, in its own frame
SH_X, SH_UP = 0.2, 0.55

# channels, in this order in each pose: (name, size, scale to the stored integer)
CH = [('hy', 1, 100), ('sy', 1, 100), ('drop', 1, 100), ('air', 1, 100), ('lean', 1, 100), ('bend', 1, 100), ('grip', 1, 100),
      ('h', 3, 100), ('d', 3, 100), ('n', 3, 100), ('e', 3, 100), ('f', 3, 100), ('fe', 3, 100)]

# The ready position (the game's own, js/rig3d.js readyAt): racket out in
# front, its head up and to the left, the free hand on its throat.
READY = dict(
    hy=0.0, sy=0.0, drop=0.0, air=0.0, lean=0.0, bend=0.0, grip=1.0,
    h=np.array([-0.16, -0.30, 0.45]),                 # (three.js: -x is his right)
    d=np.array([0.45, 0.85, 0.5]), n=np.array([-1.0, 0.0, 0.2]),
    e=np.array([-0.18, -0.28, -0.06]),
    f=np.array([-0.04, -0.07, 0.55]), fe=np.array([0.1, -0.28, 0.1]),
)


def rot_y(v, a):
    """v (..., 3) turned by a about the vertical (three.js's rotation.y)."""
    c, s = np.cos(a), np.sin(a)
    x, y, z = v[..., 0], v[..., 1], v[..., 2]
    return np.stack([x * c + z * s, y, -x * s + z * c], axis=-1)


def three(v):
    """(rx, up, fw) to three.js (x is his left)."""
    v = np.asarray(v, dtype=float)
    return np.stack([-v[..., 0], v[..., 1], v[..., 2]], axis=-1)


def unit(v): return v / np.maximum(1e-9, np.linalg.norm(v, axis=-1, keepdims=True))


def ortho(n, d):
    """n made square to d (the strings' facing to the shaft), unit length."""
    return unit(n - np.sum(n * d, axis=-1, keepdims=True) * d)


# ---------------- from the capture ----------------

def from_capture(m):
    """A player's mean stroke (mocap.players) as channels on mocap.T."""
    sy = -np.radians(m['shYaw']); hy = -np.radians(m['hipYaw'])
    arm = np.nanpercentile(np.linalg.norm(m['hand'] - m['sh'], axis=1), 95)
    k = ARM / arm                                     # their arm to the model's
    tor = lambda v: rot_y(three(v), -sy)              # into the chest's own frame
    mid = (m['sh'] + m['lsh']) / 2
    pel = np.stack([np.zeros_like(m['pel']), m['pel'], np.zeros_like(m['pel'])], axis=1)
    c = unit(tor(mid - pel))
    d = unit(tor(m['dir']))
    out = dict(hy=hy, sy=sy, drop=(DATA_PEL - m['pel']) * 0.8, air=np.zeros_like(sy),
               lean=np.arctan2(c[:, 2], c[:, 1]), bend=np.arcsin(np.clip(-c[:, 0], -1, 1)),
               grip=np.clip((0.24 - m['hands']) / 0.08, 0, 1),
               h=tor(m['hand'] - m['sh']) * k, d=d, n=ortho(tor(m['nrm']), d),
               e=tor(m['el'] - m['sh']) * k, f=tor(m['lhand'] - m['lsh']) * k, fe=tor(m['lel'] - m['lsh']) * k)
    return out


def extend(per):
    """Every player's curves over the whole span any player covers: outside
    their own capture they follow everyone else's, kept as far from them as
    at their first (last) captured moment, so the mean doesn't jump where
    one player's capture starts or ends."""
    names = [n for n, s, _ in CH]
    stack = lambda P, n: np.stack([P[p][n] for p in P])
    ref = {n: np.nanmean(stack(per, n), axis=0) for n in names}
    for _ in range(4):
        ext = {}
        for p, m in per.items():
            ok = ~np.isnan(m['sy'])
            i0, i1 = np.flatnonzero(ok)[[0, -1]]
            e = {}
            for n in names:
                a = m[n].copy()
                a[:i0] = ref[n][:i0] + (a[i0] - ref[n][i0])
                a[i1 + 1:] = ref[n][i1 + 1:] + (a[i1] - ref[n][i1])
                e[n] = a
            ext[p] = e
        ref = {n: np.nanmean(stack(ext, n), axis=0) for n in names}
    return ext


def blend(ext, weights):
    names = [n for n, s, _ in CH]
    ws = {p: weights.get(p, 0.5) for p in ext}
    tot = sum(ws.values())
    out = {n: sum(ws[p] * ext[p][n] for p in ext) / tot for n in names}
    out['d'] = unit(out['d']); out['n'] = ortho(out['n'], out['d'])
    return out


def resample(c, src_t, a, b):
    """Captured curves c on src_t, onto TAU between a and b (NaN outside)."""
    out = {}
    for n, size, _ in CH:
        v = c[n]
        if size == 1: r = np.interp(TAU, src_t, v, left=np.nan, right=np.nan)
        else: r = np.stack([np.interp(TAU, src_t, v[:, k], left=np.nan, right=np.nan) for k in range(size)], axis=1)
        r[(TAU < a - 1e-9) | (TAU > b + 1e-9)] = np.nan
        out[n] = r
    return out


def hermite(p0, v0, p1, v1, u, dur):
    h00 = 2 * u ** 3 - 3 * u ** 2 + 1; h10 = u ** 3 - 2 * u ** 2 + u
    h01 = -2 * u ** 3 + 3 * u ** 2; h11 = u ** 3 - u ** 2
    sh = (-1,) + (1,) * (np.ndim(p0))
    r = lambda x: np.reshape(x, sh) if np.ndim(p0) else x
    return r(h00) * p0 + r(h10) * dur * v0 + r(h01) * p1 + r(h11) * dur * v1


def join_ready(c, a, b, start=T0, end=T1, keys_before=(), keys_after=()):
    """Fill a table's ends: from the ready position (still) at start into the
    capture at a, moving as it moves there, and out of it at b back to ready
    by end. keys_*: (tau, {channel: value}) poses to pass through on the way."""
    i_a = int(np.flatnonzero(TAU >= a - 1e-9)[0]); i_b = int(np.flatnonzero(TAU <= b + 1e-9)[-1])
    for n, size, _ in CH:
        v = c[n]
        # (the capture's own speed where it starts and ends: one-sided, as
        # there's nothing beyond)
        va = (v[i_a + 2] - v[i_a]) / (2 * STEP)
        vb = (v[i_b] - v[i_b - 2]) / (2 * STEP)
        # (the ready position's direction vectors interpolate as vectors;
        # they're made unit length again below)
        def run(t0, p0, v0, t1, p1, v1):
            m = (TAU >= t0 - 1e-9) & (TAU <= t1 + 1e-9)
            u = (TAU[m] - t0) / (t1 - t0)
            v[m] = hermite(p0, v0, p1, v1, u, t1 - t0)
        pts = [(start, READY[n], READY[n] * 0)] + [(t, k[n], None) for t, k in keys_before if n in k] + [(TAU[i_a], v[i_a], va)]
        for (t0, p0, v0), (t1, p1, v1) in zip(pts, pts[1:]):
            run(t0, p0, v0 if v0 is not None else (p1 - p0) / (t1 - t0) * 0.5, t1, p1, v1 if v1 is not None else (p1 - p0) / (t1 - t0) * 0.5)
        pts = [(TAU[i_b], v[i_b], vb)] + [(t, k[n], None) for t, k in keys_after if n in k] + [(end, READY[n], READY[n] * 0)]
        for (t0, p0, v0), (t1, p1, v1) in zip(pts, pts[1:]):
            run(t0, p0, v0 if v0 is not None else (p1 - p0) / (t1 - t0) * 0.5, t1, p1, v1 if v1 is not None else (p1 - p0) / (t1 - t0) * 0.5)
        v[TAU < start - 1e-9] = READY[n]
        v[TAU > end + 1e-9] = READY[n]
    c['d'] = unit(c['d']); c['n'] = ortho(c['n'], c['d'])
    return c


# ---------------- drawn by hand ----------------
# Key poses in the model's own frame and units (rx to his right, up, fw to
# the net), from the point under his hips: positions of the racket hand (h),
# the free hand (f) and the racket arm's elbow (e; optional), where the racket points (d)
# and the strings face (n); sy, hy: the shoulders' and hips' turn, degrees,
# positive with the right side back; drop: the hips below the ready
# position; air: feet off the court; lean (forwards), bend (to his right),
# radians; grip 1: both hands on the racket.

def shoulder(sy, i):
    """The model's shoulder i (0 right, 1 left) at turn sy (three.js radians)."""
    return rot_y(np.array([-SH_X if i == 0 else SH_X, 0.0, 0.0]), sy)


def swivel(f):
    """Which way a free arm's elbow points for a hand at f from its shoulder
    (chest's frame, three.js; his left arm): out and down with the arm in
    front of him, out and back hanging, out and forwards raised. The pointer
    for an arm straight ahead, turned with the arm the short way round, so it
    never flips as the arm moves (only an arm straight back has no answer)."""
    a = unit(f)
    p = np.array([0.55, -0.83, 0.0])
    # (p turned by the turn that takes +z to a)
    x, y, z = a[..., 0], a[..., 1], a[..., 2]
    k = 1 / np.maximum(0.05, 1 + z)
    return np.stack([p[0] * (1 - x * x * k) - p[1] * x * y * k,
                     p[1] * (1 - y * y * k) - p[0] * x * y * k,
                     -p[0] * x - p[1] * y], axis=-1)


def drawn(keys):
    """Key poses (by tau) to a table: every value made into the chest's frame
    at its key, then a smooth curve through them (Catmull-Rom)."""
    rows = []
    for t, k in keys:
        sy = -math.radians(k.get('sy', 0)); hy = -math.radians(k.get('hy', 0))
        hipY = HIP - k.get('drop', 0)
        sh_at = lambda i: np.array([0, hipY + SH_UP, 0]) + shoulder(sy, i)
        tor = lambda v: rot_y(np.asarray(v), -sy)
        r = dict(hy=hy, sy=sy, drop=k.get('drop', 0), air=k.get('air', 0), lean=k.get('lean', 0), bend=k.get('bend', 0), grip=k.get('grip', 0))
        if k.get('ready'):
            r.update({n: READY[n] for n in ['h', 'd', 'n', 'e', 'f', 'fe']})
            r.update({n: k[n] for n in ['hy', 'sy', 'drop', 'air', 'lean', 'bend', 'grip'] if n in k and n not in ('hy', 'sy')})
            rows.append((t, r)); continue
        h = three(k['h']); d = unit(three(k['d']))
        r['h'] = tor(h - sh_at(0)); r['d'] = tor(d)
        r['n'] = ortho(tor(three(k['n'])), r['d'])
        r['e'] = tor(three(k['e']) - sh_at(0)) if 'e' in k else None
        f = three(k['f']) if 'f' in k else None
        r['f'] = tor(f - sh_at(1)) if f is not None else None
        rows.append((t, r))
    # (a missing elbow: the arm hangs naturally, the elbow down and out)
    for t, r in rows:
        if r['e'] is None: r['e'] = r['h'] * 0.5 + np.array([-0.12, -0.16, -0.08])
        if r['f'] is None: r['f'] = READY['f']
        r['fe'] = r['f'] * 0.5   # (its elbow: below)
    ts = np.array([t for t, _ in rows])
    out = {}
    for n, size, _ in CH:
        P = np.array([np.atleast_1d(np.asarray(r[n], dtype=float)) for _, r in rows])
        vals = []
        for tau in TAU:
            j = int(np.clip(np.searchsorted(ts, tau, side='right') - 1, 0, len(ts) - 2))
            t1, t2 = ts[j], ts[j + 1]
            u = np.clip((tau - t1) / (t2 - t1), 0, 1)
            p1, p2 = P[j], P[j + 1]
            # tangents (Catmull-Rom, for uneven key spacing); still at both ends
            m1 = (P[j + 1] - P[j - 1]) / (ts[j + 1] - ts[j - 1]) if j > 0 else p1 * 0
            m2 = (P[j + 2] - P[j]) / (ts[j + 2] - ts[j]) if j + 2 < len(ts) else p2 * 0
            vals.append(hermite(p1, m1, p2, m2, np.array([u]), t2 - t1)[0])
        a = np.array(vals)
        out[n] = a[:, 0] if size == 1 else a
    out['d'] = unit(out['d']); out['n'] = ortho(out['n'], out['d'])
    out['fe'] = out['f'] * 0.5 + swivel(out['f']) * 0.17
    return out


R = dict(ready=True)

# One-handed backhand (the Philosopher, after Tsitsipas): a long, high
# backswing that the free hand steers by the racket's throat, the shoulders
# turned past side-on; the free hand lets go as the racket drops, and the
# arm swings through straight, meeting the ball well in front with the
# shoulders still closed; a high finish, the arms spread wide like wings,
# the chest still side-on.
BH1 = [
    (-0.95, dict(R, grip=1)),
    (-0.62, dict(sy=-75, hy=-50, drop=0.05, grip=1, bend=-0.05,
                 h=[-0.25, 1.22, 0.32], d=[-0.25, 0.85, 0.3], n=[-1, 0, 0.1], e=[-0.05, 1.05, 0.22])),
    (-0.38, dict(sy=-118, hy=-78, drop=0.09, grip=1, bend=-0.1, lean=0.08,
                 h=[-0.10, 1.30, -0.20], d=[0.15, 0.75, -0.65], n=[-0.2, 0.6, 0.75], e=[0.0, 1.05, 0.10])),
    (-0.22, dict(sy=-118, hy=-80, drop=0.10, grip=1, bend=-0.08, lean=0.1,
                 h=[-0.16, 1.05, -0.28], d=[0.2, 0.1, -0.97], n=[-0.15, 0.95, -0.1], e=[0.02, 1.0, 0.05])),
    (-0.12, dict(sy=-100, hy=-68, drop=0.10, grip=0.3, lean=0.08,
                 h=[-0.38, 0.80, -0.12], d=[0.05, -0.35, -0.94], n=[-1, -0.1, 0.0], e=[-0.10, 0.98, 0.05],
                 f=[-0.20, 1.02, -0.32])),
    (-0.05, dict(sy=-78, hy=-50, drop=0.07, lean=0.05,
                 h=[-0.40, 0.82, 0.25], d=[-0.55, -0.25, -0.8], n=[-0.8, 0.1, 0.6],
                 f=[-0.35, 1.15, -0.40])),
    (0.0, dict(sy=-62, hy=-38, drop=0.05, lean=0.05,
               h=[-0.24, 0.92, 0.55], d=[-1.0, -0.12, 0.08], n=[0.05, 0.05, 1], f=[-0.42, 1.20, -0.42])),
    (0.07, dict(sy=-55, hy=-28, drop=0.02,
                h=[-0.05, 1.22, 0.62], d=[-0.55, 0.62, 0.55], n=[0.4, 0.55, 0.75], f=[-0.48, 1.28, -0.46])),
    (0.18, dict(sy=-48, hy=-20, drop=-0.01,
                h=[0.25, 1.62, 0.42], d=[-0.05, 0.85, -0.5], n=[0.85, 0.2, 0.4], e=[0.25, 1.38, 0.30], f=[-0.50, 1.32, -0.48])),
    (0.42, dict(sy=-42, hy=-15, drop=0.0,
                h=[0.32, 1.58, 0.32], d=[0.1, 0.7, -0.7], n=[0.9, 0.3, 0.3], e=[0.32, 1.32, 0.22], f=[-0.48, 1.25, -0.42])),
    (0.80, dict(R, grip=1)),
]

# The serve (both, after Medvedev's and Tsitsipas's): the toss arm goes up as
# the racket goes down and back, to the trophy (side-on, knees bent, the
# left shoulder up, back arched); the legs drive, the racket drops behind his
# shoulder for a moment and whips up to meet the ball at full stretch, on
# his toes; he lands leaning in, the racket finishing by his left hip.
# The game's toss is 0.54 s from leaving the hand to its peak, where it's hit.
# Before the toss he stands side-on, the racket out in front with the free
# hand (and the ball) at its throat, and the racket arm bent out to his side,
# where the game's camera behind him sees it past his body.
SET = dict(sy=50, hy=52, drop=0.03, grip=1,
           h=[0.35, 1.03, 0.14], d=[-0.25, 0.42, 0.9], n=[-1, 0, 0.1], e=[0.42, 1.10, -0.13], f=[0.24, 1.14, 0.42])
SERVE = [
    (-0.95, dict(R, grip=1)),
    (-0.70, SET),
    (-0.54, dict(sy=92, hy=68, drop=0.05, bend=0.12, lean=-0.04,
                 h=[0.42, 0.92, -0.05], d=[0.25, -0.45, -0.85], n=[1, 0, -0.3], f=[0.22, 1.30, 0.30])),
    (-0.34, dict(sy=105, hy=75, drop=0.12, bend=0.32, lean=-0.12,
                 h=[0.46, 1.66, -0.14], d=[0.2, 0.9, -0.35], n=[1, 0, 0.3], e=[0.52, 1.42, -0.02],
                 f=[0.18, 2.02, 0.32])),
    (-0.16, dict(sy=95, hy=55, drop=0.08, bend=0.25, lean=-0.1,
                 h=[0.44, 1.70, -0.18], d=[0.25, 0.55, -0.8], n=[1, 0, 0.3], e=[0.50, 1.50, 0.0],
                 f=[0.12, 1.85, 0.30])),
    (-0.08, dict(sy=62, hy=25, drop=0.0, bend=0.12, lean=-0.04,
                 h=[0.38, 1.72, -0.16], d=[0.25, -0.75, -0.6], n=[0.95, 0.2, 0.2], e=[0.40, 1.80, 0.06],
                 f=[0.0, 1.45, 0.30])),
    (0.0, dict(sy=12, hy=-8, drop=-0.10, air=0.03, bend=-0.22, lean=0.12,
               h=[0.18, 2.02, 0.26], d=[0.0, 0.95, 0.3], n=[0, -0.3, 1], e=[0.25, 1.75, 0.2],
               f=[-0.12, 1.15, 0.22])),
    (0.12, dict(sy=-22, hy=-30, drop=-0.04, air=0.06, lean=0.35,
                h=[-0.04, 1.45, 0.58], d=[-0.35, -0.4, 0.85], n=[-0.9, 0.2, -0.2], f=[-0.30, 1.05, 0.15])),
    (0.28, dict(sy=-45, hy=-40, drop=0.08, air=0.0, lean=0.25,
                h=[-0.38, 0.95, 0.26], d=[-0.6, -0.8, 0.1], n=[0.3, -0.1, 1], f=[-0.32, 1.02, 0.0])),
    (0.80, dict(R, grip=1)),
]

# The smash: side-on early, the racket already up behind his head and the
# free arm pointing at the ball, then as a serve from the trophy.
SMASH = [
    (-0.95, dict(R, grip=1)),
    (-0.60, dict(sy=88, hy=65, drop=0.06, bend=0.22, lean=-0.06,
                 h=[0.44, 1.62, -0.08], d=[0.15, 0.95, -0.2], n=[1, 0, 0.3], e=[0.50, 1.40, 0.0],
                 f=[0.10, 1.95, 0.42])),
    (-0.28, dict(sy=100, hy=70, drop=0.10, bend=0.28, lean=-0.1,
                 h=[0.46, 1.66, -0.12], d=[0.2, 0.9, -0.35], n=[1, 0, 0.3], e=[0.52, 1.44, -0.02],
                 f=[0.12, 2.0, 0.40])),
    (-0.09, dict(sy=62, hy=25, drop=0.02, bend=0.12, lean=-0.04,
                 h=[0.38, 1.72, -0.15], d=[0.25, -0.72, -0.62], n=[0.95, 0.2, 0.2], e=[0.40, 1.80, 0.06],
                 f=[0.0, 1.45, 0.32])),
    (0.0, dict(sy=10, hy=-8, drop=-0.06, air=0.02, bend=-0.2, lean=0.15,
               h=[0.18, 2.0, 0.30], d=[0.0, 0.92, 0.38], n=[0, -0.35, 1], e=[0.25, 1.74, 0.22],
               f=[-0.12, 1.15, 0.22])),
    (0.12, dict(sy=-25, hy=-30, drop=-0.02, air=0.03, lean=0.35,
                h=[-0.04, 1.42, 0.60], d=[-0.35, -0.45, 0.82], n=[-0.9, 0.2, -0.2], f=[-0.30, 1.05, 0.15])),
    (0.28, dict(sy=-45, hy=-40, drop=0.08, lean=0.25,
                h=[-0.38, 0.95, 0.26], d=[-0.6, -0.8, 0.1], n=[0.3, -0.1, 1], f=[-0.32, 1.02, 0.0])),
    (0.80, dict(R, grip=1)),
]

# A toss that isn't hit: the racket comes down out of the trophy, the free
# hand waits under the ball, catches it by his head (tau 0) and gives with
# it, and he's back where a serve starts (SERVE at -0.70). The ball falls
# where the game tosses it: 0.217 to his right, 0.304 in front of him.
CATCH = [
    (-0.95, dict(sy=95, hy=62, drop=0.08, bend=0.22, lean=-0.08,
                 h=[0.44, 1.66, -0.16], d=[0.2, 0.75, -0.6], n=[1, 0, 0.3], e=[0.50, 1.46, 0.0], f=[0.16, 1.92, 0.32])),
    (-0.42, dict(sy=88, hy=60, drop=0.07, bend=0.16, lean=-0.05,
                 h=[0.46, 1.52, -0.12], d=[0.25, 0.85, -0.45], n=[1, 0, 0.3], e=[0.50, 1.30, -0.02], f=[0.19, 1.86, 0.33])),
    (-0.18, dict(sy=72, hy=50, drop=0.06, bend=0.08,
                 h=[0.48, 1.26, 0.0], d=[0.35, 0.92, 0.1], n=[1, -0.2, 0.2], f=[0.215, 1.66, 0.32])),
    (0.0, dict(sy=62, hy=44, drop=0.06, bend=0.03, lean=0.02,
               h=[0.46, 1.10, 0.08], d=[0.38, 0.85, 0.35], n=[0.8, -0.3, 0.2], f=[0.217, 1.36, 0.304])),
    (0.12, dict(sy=58, hy=44, drop=0.10, lean=0.04,
                h=[0.45, 1.02, 0.10], d=[0.36, 0.80, 0.45], n=[0.8, -0.3, 0.2], f=[0.225, 1.15, 0.33])),
    (0.28, dict(sy=62, hy=50, drop=0.07, lean=0.02,
                h=[0.40, 1.02, 0.18], d=[0.25, 0.68, 0.7], n=[0.5, -0.4, 0.2], f=[0.19, 1.12, 0.40])),
    (0.62, SET),
    (0.80, SET),
]

# The slices (both, one-handed on either side): the racket set high, above
# the ball, its strings open to the sky; it comes down and through the ball
# on a long, shallow slope, the forearm and racket kept in the shape of an L,
# and carries on out towards the net at waist height, strings up, never over
# the shoulder. On the backhand the shoulders stay side-on and the free arm,
# which steadied the racket's throat, goes back to balance it.
BH_SLICE = [
    (-0.95, dict(R, grip=1)),
    (-0.60, dict(sy=-72, hy=-48, drop=0.05, grip=1, bend=-0.04,
                 h=[-0.20, 1.30, 0.30], d=[-0.15, 0.9, 0.1], n=[-0.75, 0.2, 0.6], e=[-0.02, 1.12, 0.26])),
    (-0.36, dict(sy=-104, hy=-68, drop=0.08, grip=1, bend=-0.08, lean=0.06,
                 h=[-0.28, 1.42, 0.02], d=[-0.05, 0.80, -0.6], n=[-0.3, 0.55, 0.78], e=[-0.10, 1.16, 0.20])),
    (-0.18, dict(sy=-102, hy=-68, drop=0.10, grip=0.7, bend=-0.06, lean=0.1,
                 h=[-0.34, 1.34, 0.02], d=[-0.25, 0.62, -0.74], n=[-0.2, 0.7, 0.7], e=[-0.14, 1.12, 0.20])),
    (-0.08, dict(sy=-92, hy=-60, drop=0.10, lean=0.12,
                 h=[-0.38, 1.16, 0.26], d=[-0.68, 0.45, -0.52], n=[-0.2, 0.55, 0.85], f=[-0.42, 1.10, -0.30])),
    (0.0, dict(sy=-78, hy=-50, drop=0.09, lean=0.12,
               h=[-0.26, 0.98, 0.52], d=[-0.96, 0.18, 0.08], n=[0.0, 0.38, 1], f=[-0.46, 1.08, -0.42])),
    (0.10, dict(sy=-68, hy=-44, drop=0.08, lean=0.12,
                h=[-0.06, 0.88, 0.72], d=[-0.72, 0.10, 0.62], n=[0.35, 0.8, 0.5], f=[-0.50, 1.10, -0.46])),
    (0.24, dict(sy=-52, hy=-34, drop=0.06, lean=0.08,
                h=[0.22, 0.97, 0.68], d=[-0.18, 0.26, 0.94], n=[0.2, 0.95, -0.2], f=[-0.50, 1.12, -0.42])),
    (0.42, dict(sy=-40, hy=-26, drop=0.04, lean=0.04,
                h=[0.32, 1.08, 0.55], d=[0.0, 0.42, 0.9], n=[0.1, 0.9, -0.4], f=[-0.48, 1.08, -0.30])),
    (0.80, dict(R, grip=1)),
]
FH_SLICE = [
    (-0.95, dict(R, grip=1)),
    (-0.60, dict(sy=62, hy=42, drop=0.05,
                 h=[0.40, 1.34, 0.22], d=[0.1, 0.95, 0.05], n=[0.5, 0.0, 0.85], f=[-0.02, 1.22, 0.52])),
    (-0.36, dict(sy=84, hy=55, drop=0.08, bend=0.05,
                 h=[0.50, 1.46, -0.06], d=[0.15, 0.85, -0.5], n=[0.1, 0.5, 0.85], e=[0.44, 1.20, -0.12], f=[0.02, 1.26, 0.52])),
    (-0.18, dict(sy=76, hy=48, drop=0.10, bend=0.04, lean=0.05,
                 h=[0.54, 1.38, -0.04], d=[0.35, 0.62, -0.70], n=[0.1, 0.72, 0.68], e=[0.46, 1.14, -0.10], f=[-0.10, 1.22, 0.48])),
    (-0.08, dict(sy=52, hy=30, drop=0.10, lean=0.08,
                 h=[0.50, 1.18, 0.20], d=[0.72, 0.42, -0.50], n=[0.1, 0.6, 0.8], f=[-0.26, 1.16, 0.38])),
    (0.0, dict(sy=30, hy=16, drop=0.09, lean=0.10,
               h=[0.36, 0.98, 0.46], d=[0.97, 0.16, 0.05], n=[0.0, 0.38, 1], f=[-0.36, 1.12, 0.26])),
    (0.10, dict(sy=8, hy=4, drop=0.08, lean=0.10,
                h=[0.25, 0.88, 0.64], d=[0.74, 0.08, 0.62], n=[-0.35, 0.8, 0.5], f=[-0.42, 1.10, 0.16])),
    (0.24, dict(sy=-10, hy=-6, drop=0.06, lean=0.06,
                h=[0.14, 0.96, 0.66], d=[0.42, 0.26, 0.88], n=[-0.2, 0.95, -0.2], f=[-0.44, 1.10, 0.12])),
    (0.42, dict(sy=-14, hy=-8, drop=0.04, lean=0.03,
                h=[0.10, 1.06, 0.58], d=[0.24, 0.45, 0.86], n=[-0.1, 0.9, -0.4], f=[-0.40, 1.10, 0.20])),
    (0.80, dict(R, grip=1)),
]

# Weights of the captured players (3DTennisDS numbers them 1-10) for each
# character: the ones whose strokes look most like theirs count most.
#  forehand: 6 (biggest turn, highest contact, rises through it), 4 (rises)
#  for the Philosopher; 5 (flat, the hand furthest back, wraps round the
#  neck) and 2 (flat) for the Octopus. Two-handed backhand: 5, 9, 1 flattest.
STYLE = {
    'philosopher': {'fhb': {6: 3, 4: 2, 1: 1, 3: 1, 2: 0.5, 5: 0.5, 9: 0.5}},
    'octopus': {'fhb': {5: 3, 2: 2, 9: 1.5, 3: 1, 1: 0.5, 4: 0.5, 6: 0.5},
                'bhb': {5: 3, 9: 2, 1: 2, 2: 1, 3: 0.5, 4: 0.5, 6: 0.5}},
    'both': {'fhvb': {5: 1, 6: 1, 10: 0.3}, 'bhvb': {5: 1, 6: 1, 10: 1, 1: 0.3, 9: 0.3}},
}
# where the capture is used (the rest is the way in from, and out to, ready)
SPAN = {'fhb': (-0.55, 0.42), 'bhb': (-0.5, 0.42), 'fhvb': (-0.2, 0.25), 'bhvb': (-0.15, 0.28)}
# the volleys: the shoulders turn early and a short way, the racket set
# up at the side, head up, before the punch
VOLLEY_IN = {'fhvb': -0.6, 'bhvb': -0.6}
VOLLEY_OUT = 0.6


def finish_over(c, to, start=0.1, k=0.75):
    """The follow-through finishing over the shoulder (to: where the racket
    points then, in the model's frame), not wrapped down round behind the
    neck as the capture's last frames have it: from the game's camera,
    behind the player, that reads as the racket behind his back."""
    w = np.clip((TAU - start) / 0.14, 0, 1)
    w = (w * w * (3 - 2 * w) * k)[:, None]
    ok = ~np.isnan(c['d'][:, 0])
    to = rot_y(np.tile(unit(np.asarray(to, dtype=float)), (len(TAU), 1)), -np.nan_to_num(c['sy']))   # (into the chest's frame)
    d = c['d'].copy()
    d[ok] = unit(d[ok] * (1 - w[ok]) + to[ok] * w[ok])
    c['d'] = d
    c['n'][ok] = ortho(c['n'][ok], d[ok])
    return c


def captured(root, kind, weights, cache, finish=None):
    import mocap
    if kind not in cache:
        per = mocap.players(root, kind, 18 if kind in ('fhb', 'bhb') else 8)
        per = {p: from_capture(m) for p, m in per.items() if p in range(1, 11)}
        cache[kind] = extend(per)
        print(f'  {kind}: {len(per)} players', file=sys.stderr)
    c = blend(cache[kind], weights)
    import mocap
    a, b = SPAN[kind]
    c = resample(c, mocap.T, a, b)
    if finish is not None: c = finish_over(c, finish)
    if kind in VOLLEY_IN: return join_ready(c, a, b, start=VOLLEY_IN[kind], end=VOLLEY_OUT)
    return join_ready(c, a, b)


def encode(table):
    cols = []
    for n, size, sc in CH:
        v = np.asarray(table[n], dtype=float).reshape(len(TAU), size)
        if np.isnan(v).any(): raise ValueError(f'{n}: gaps')
        cols.append(np.round(v * sc).astype(int))
    return np.concatenate(cols, axis=1).reshape(-1).tolist()


def main(root=None):
    if root is None:
        if len(sys.argv) < 2: sys.exit(__doc__)
        root = sys.argv[1]
    cache = {}
    S = {}
    # (finishes: the Philosopher's high over his left shoulder, the Octopus's
    # lower and round to the side; his backhand's over the right shoulder.
    # Three.js: +x is the player's left)
    S['philosopher.fh'] = captured(root, 'fhb', STYLE['philosopher']['fhb'], cache, finish=[0.35, 0.5, -0.8])
    S['octopus.fh'] = captured(root, 'fhb', STYLE['octopus']['fhb'], cache, finish=[0.5, 0.2, -0.85])
    S['octopus.bh'] = captured(root, 'bhb', STYLE['octopus']['bhb'], cache, finish=[-0.45, 0.45, -0.8])
    S['philosopher.bh'] = drawn(BH1)
    S['fhv'] = captured(root, 'fhvb', STYLE['both']['fhvb'], cache)
    S['bhv'] = captured(root, 'bhvb', STYLE['both']['bhvb'], cache)
    S['serve'] = drawn(SERVE)
    S['oh'] = drawn(SMASH)
    S['catch'] = drawn(CATCH)
    S['fhs'] = drawn(FH_SLICE)
    S['bhs'] = drawn(BH_SLICE)
    lines = [
        '// The 3D players\' strokes, made by tools/strokes/build.py: do not edit by hand.',
        '// Forehands, two-handed backhand and volleys from motion capture of real',
        '// players (3DTennisDS, https://tennisdb.cs.pollub.pl, Lublin University of',
        '// Technology); the one-handed backhand, slices, serve and smash drawn after them.',
        '// Each: a pose every STEP s of the stroke\'s clock from T0 (0: the ball is',
        '// struck), CH numbers a pose, each the stored integer / 100.',
        f'export const STEP = {STEP}, T0 = {T0}, N = {len(TAU)};',
        'export const CH = ' + str({n: [sum(s for _, s, _ in CH[:i]), s] for i, (n, s, _) in enumerate(CH)}).replace("'", '') + ';',
        f'export const W = {sum(s for _, s, _ in CH)};',
        'export const STROKES = {',
    ]
    for k, t in S.items():
        lines.append(f"  '{k}': [{','.join(map(str, encode(t)))}],")
    lines.append('};')
    out = os.path.join(HERE, '..', '..', 'js', 'strokes.js')
    with open(out, 'w') as fh: fh.write('\n'.join(lines) + '\n')
    print(f'wrote {os.path.relpath(out)} ({os.path.getsize(out) // 1024} KB)', file=sys.stderr)
    return S


if __name__ == '__main__':
    main()
