# a grey look at the bodies' shapes (python quick.py out.png [sedan van ...]): soft light, from the side, the front corner and the rear corner
import numpy as np, sys
from PIL import Image
from shape import CARS
def march(c, eye, at, W=620, H=330, fov=17):
    f = at - eye; f /= np.linalg.norm(f); r = np.cross(f, [0, 0, 1.]); r /= np.linalg.norm(r); u = np.cross(r, f); k = np.tan(np.radians(fov / 2))
    X, Y = np.meshgrid((np.arange(W) + .5) / W * 2 - 1, 1 - (np.arange(H) + .5) / H * 2); d = f + X[..., None] * k * r + Y[..., None] * k * H / W * u; d = (d / np.linalg.norm(d, axis=-1, keepdims=True)).reshape(-1, 3)
    t = np.full(len(d), np.linalg.norm(at - eye) - 3.2); live = np.ones(len(d), bool); hit = np.zeros(len(d), bool)
    for i in range(110):
        j = np.nonzero(live)[0]
        if not len(j): break
        P = eye + d[j] * t[j, None]; v = c.f(*P.T); h = v < .0012; hit[j[h]] = True; live[j[h]] = False; t[j[~h]] += np.maximum(v[~h] * .7, .002); live[j[t[j] > np.linalg.norm(at - eye) + 3.5]] = False
    img = np.full((len(d), 3), 40.); j = np.nonzero(hit)[0]; P = eye + d[j] * t[j, None]; n, _ = c.normal(P); wl = c.well(*P.T) < .004
    R = d[j] - 2 * (d[j] * n).sum(1, keepdims=True) * n
    s = .16 + .45 * np.clip(n[:, 2], 0, 1) + .55 * (np.abs(R[:, 2] - .35) < .10) + .25 * (np.abs(R[:, 2] - .75) < .05); s[wl] = .03
    img[j] = np.clip(s, 0, 1)[:, None] * np.array([215, 220, 235]); return img.reshape(H, W, 3).astype('u1')
if __name__ == '__main__':
    rows = []
    for c in [c for c in CARS if c.name in sys.argv[2:] or len(sys.argv) < 3]:
        at = np.array([0, 0, .72]); rows.append(np.concatenate([march(c, np.array(e, float), at) for e in ((0, 17, 1.2), (12, 11, 3.2), (-12, 11, 3.2))], 1))
    Image.fromarray(np.concatenate(rows)).save(sys.argv[1])
