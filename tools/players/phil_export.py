import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
import pickle, numpy as np, export as X, time
from PIL import Image, ImageDraw
import mhp
D = pickle.load(open(WORK + 'parts.pkl', 'rb')); parts = D['parts']; J = D['joints']; N = D['names']
# free corner of the skin picture, for leather and eyes (their colour is in the vertices)
S = 1024; im = Image.new('L', (256, 256)); d = ImageDraw.Draw(im); sk = next(p for p in parts if p['name'] == 'skin')
for q in sk['f']: d.polygon([(sk['uv'][i][0] * 256, (1 - sk['uv'][i][1]) * 256) for i in q], fill=255)
from scipy.ndimage import distance_transform_edt
dt = distance_transform_edt(np.pad(np.array(im)[1:-1, 1:-1] == 0, 1)); y, x = np.unravel_index(dt.argmax(), dt.shape); print('free', x, y, dt.max())
for p in parts:
    if p['mat'] in ('leather', 'eye'): p['uv'] = np.tile([(x + .5) / 256, 1 - (y + .5) / 256], (len(p['v']), 1))
a = np.asarray(Image.open(mhp.A + 'textures/skin_middleage_caucasian_male_bare.jpg').convert('RGB').resize((S, S), Image.LANCZOS)).astype(float) / 255
b = np.asarray(Image.open(mhp.A + 'textures/skin_old_caucasian_male_bare.jpg').convert('RGB').resize((S, S), Image.LANCZOS)).astype(float) / 255
a = (.55 * a + .45 * b); m = a.mean((0, 1)); a = a + (a - np.asarray(Image.fromarray((a * 255).astype(np.uint8)).resize((64, 64), Image.BOX).resize((S, S), Image.BICUBIC)) / 255.) * .8     # crisper pores and creases
a = np.clip(a, 0, 1) ** 1.25 * np.array([1.0, .93, .84]); im = (np.clip(a, 0, 1) * 255).astype(np.uint8); r = int(dt.max() * S / 256 * .7); cx, cy = int((x + .5) * S / 256), int((y + .5) * S / 256); im[cy - r:cy + r, cx - r:cx + r] = 255
Image.fromarray(im).save(WORK + 'out/philosopher-skin.jpg', quality=88)
MATS = dict(skin=('skin', 'leather', 'eye'), cloth=('cloth',), hair=('hair',), metal=('metal', 'metal2'), glow=('glow',))
eye = J['head'] + [0, .04, .1]
keep = lambda p: np.clip(1 - np.linalg.norm(p['v'] - eye, axis=1) / .16, 0, 1) if p['name'] == 'skin' else None
t0 = time.time()
# how much of each part is kept: in full, and the light one for the Smooth and Balanced graphics
FULL = dict(skin=.26, chiton=.30, sash=.5)
LIGHT = dict(skin=.052, chiton=.050, sash=.10, hem=.35, belt=.2, beltglow=.2, sasha=.2, sashb=.2, greave=.4, bracer=.3, laurel=.18, twig=.25, hair=.12, beard=.11, fringe=.18, haircap=.3, beardcap=.25, strap=.2, anklestrap=.2, eye1=.2, cybereye=.6, band=.2, bracerglow=.25)
LIGHT.update({'eye-1': .2, 'greave.L': .4, 'greave.R': .4})
SHADE = dict(skin=.06, chiton=.05, sash=.12, haircap=.4, beardcap=.3)
def figure(ratio, shade):
    M = X.merge(parts, MATS, ratio, keep)
    for m in M: m['uvq'] = m['name'] == 'skin'
    X.ao(M)
    C = X.merge([p for p in parts if p['name'] in SHADE], dict(cast=('skin', 'cloth', 'hair')), {k: v * shade for k, v in SHADE.items()}, None)[0]
    C['ao'] = np.ones(len(C['v'])); C['bare'] = True
    return M + [C]
bind = {}
for n in N:
    s = n[-2:] if n[-2:] in ('.L', '.R') else ''; b = n[:len(n) - len(s)]
    bind[n] = {'pelvis': J['hips'], 'spine': J['spine'], 'chest': J['chest'], 'neck': J['neck'], 'head': J['head'], 'mane': J['head']}.get(b, None) if not s else {'armA': J['arm' + s], 'armB': J['arm' + s], 'foreA': J['elbow' + s], 'foreB': J['elbow' + s], 'hand': J['wrist' + s], 'thigh': J['hip' + s], 'shin': J['knee' + s], 'foot': J['ankle' + s]}.get(b) if not b.startswith('sk') else np.array([D['sk'][n][0], D['belt'] - .03, D['sk'][n][1]])
X.glb(WORK + 'out/philosopher.glb', figure(FULL, 1), N, bind)
X.glb(WORK + 'out/philosopher_light.glb', figure(LIGHT, .35), N, bind); print('models', time.time() - t0)
import phil_body as P
v = P.build(); W = P.W; g = {}
for s in ('.R', '.L'):
    fi = [i for i, w in enumerate(W[:P.NB]) if any(q.startswith(('finger2', 'finger3', 'finger4', 'finger5')) and q.endswith(s) and k > .5 for q, k in w)]; pm = [i for i, w in enumerate(W[:P.NB]) if any(q.startswith('metacarpal') and q.endswith(s) and k > .5 for q, k in w)]
    ac = P.T['hand' + s][0] @ (P.J('finger2-1' + s) - P.J('finger5-1' + s)); ac /= np.linalg.norm(ac); g[s] = (np.round(ac, 4).tolist(), np.round(v[fi].mean(0) * .62 + v[pm].mean(0) * .38 - P.JN['wrist' + s], 4).tolist())
print('GRIP', g)
# strands of hair, to tile along each lock
rng = np.random.default_rng(5); H = 128; x = np.zeros((H, H)); 
for k, a in ((64, 1.), (32, .8), (16, .5), (8, .35)): q = rng.normal(size=(6, k)); x += a * np.asarray(Image.fromarray(np.kron(q, np.ones((1, H // k)))).resize((H, H), Image.BICUBIC))
x = (x - x.min()) / (x.max() - x.min()); Image.fromarray((np.clip(.42 + .75 * x, 0, 1) * 255).astype(np.uint8)).save(WORK + 'out/hair.png')
print({k: [round(float(x), 4) for x in v] for k, v in J.items()})
