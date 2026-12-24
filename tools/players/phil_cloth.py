# The chiton: a loose linen tube on the body, let fall and belted (Blender cloth), so its folds are real
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
import numpy as np, bpy, math, human as H, stage as St, phil_body as P, mhp, time
from mathutils import Vector
from mathutils.bvhtree import BVHTree
v = P.build(); f, fu, uv = H.base_faces()
w = lambda p: np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)      # to Blender (z up)
St.reset(); St.light_studio(); sc = bpy.context.scene
body = St.mesh('body', w(v[:P.NB]), f, fu, uv); body.data.materials.append(St.mat('s', tex=mhp.A + 'textures/skin_middleage_caucasian_male_bare.jpg', rough=.5))
bvh = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
# rows of the tube: from the hem up to the armpits; then front and back panels up to the shoulders
NU, HEM, BELT, PIT = 176, .675, 1.045, 1.36
TOP = 1.535
def torso_r(z, a):
    """how far the body reaches from the axis at this height and angle, arms left out"""
    d = Vector((math.cos(a), math.sin(a), 0)); best = .09
    o = Vector((0, .01, z)) + d * .6
    hit = bvh.ray_cast(o, -d, .6)
    if hit[0] is not None:
        r = (hit[0] - Vector((0, .01, z))).length
        if r < (.235 if z > .95 else .24): best = max(best, r)
    return best
verts = []; faces = []; pins = {}; uvs = []; rest = []
zs = np.concatenate([np.linspace(HEM, BELT, 46), np.linspace(BELT, PIT, 26)[1:]])
GROW = 1.0
for r, z in enumerate(zs):
    rad = np.array([torso_r(z, 2 * math.pi * i / NU) for i in range(NU)])
    rad = np.maximum.reduce([np.roll(rad, s) for s in range(-6, 7)]); 
    for _ in range(6): rad = (np.roll(rad, 1) + rad + np.roll(rad, -1)) / 3
    if z < .98: rad = np.maximum(rad, .17)
    for i in range(NU):
        a = 2 * math.pi * i / NU; q = rad[i] + .012 + (0.05 * min(1, max(0, (BELT - z) / .25)))
        verts.append((q * math.cos(a), .01 + q * math.sin(a), z)); uvs.append((i / NU, z))
R = len(zs)
for r in range(R - 1):
    for i in range(NU): faces.append((r * NU + i, r * NU + (i + 1) % NU, (r + 1) * NU + (i + 1) % NU, (r + 1) * NU + i))
# panels: front and back, from armhole to armhole, over the shoulders to meet; a scooped neck between
def panel(sgn, cols):
    prev = [(R - 1) * NU + (c % NU) for c in cols]; m = len(cols); rows = 17
    base = np.array([verts[p] for p in prev])
    for r in range(1, rows + 1):
        t = r / rows; row = []
        for j in range(m):
            bx = base[j][0]; ax = abs(bx) / abs(base[0][0])
            tx = np.sign(bx) * (.165 * ax if ax > .35 else .165 * ax)
            x = bx + (tx - bx) * min(1, t * 1.5)
            up = min(1, max(0, (ax - .42) / .2)); up = up * up * (3 - 2 * up)       # 1 on the shoulders, 0 at the neck
            neck = 1.475 if sgn < 0 else 1.52
            h = bvh.ray_cast(Vector((x, 0.0, 1.9)), Vector((0, 0, -1)), 1); top = (h[0].z if h[0] is not None and h[0].z < 1.62 else 1.56) + .008
            zt = neck + (top - neck) * up; z = PIT + (zt - PIT) * t
            yb = .0 
            o = Vector((x, sgn * .4, z)); h = bvh.ray_cast(o, Vector((0, -sgn, 0)), .8)
            y = (h[0].y if h[0] is not None else 0.0) + sgn * .012
            if up > .5: y = y * (1 - max(0, (t - .8) / .2)) + (.004 * sgn) * max(0, (t - .8) / .2)
            row.append(len(verts)); verts.append((x, y, z))
        for j in range(m - 1): faces.append((prev[j], prev[j + 1], row[j + 1], row[j]))
        prev = row
    return prev
q = NU // 4; span = 36; m = 2 * span + 1
cf = [(3 * q + s) % NU for s in range(-span, span + 1)]; cb = [(q - s) % NU for s in range(-span, span + 1)]
tf = panel(-1, cf); tb = panel(1, cb)
ax = np.abs(np.linspace(-1, 1, m)); shoulder = []
for j in range(m - 1):
    if ax[j] > .55 and ax[j + 1] > .55 and np.sign(verts[tf[j]][0]) == np.sign(verts[tf[j + 1]][0]): faces.append((tf[j], tf[j + 1], tb[j + 1], tb[j])); shoulder += [tf[j], tf[j + 1], tb[j], tb[j + 1]]
rng = np.random.default_rng(7)
def warp(n, seed):
    """an irregular 0..n phase round the tube, so no two folds are alike"""
    r = np.random.default_rng(seed); st = r.uniform(.55, 1.6, n); st = np.concatenate([[0], np.cumsum(st)]) / st.sum() * 2 * math.pi
    return lambda a: np.interp(a % (2 * math.pi), st, np.arange(n + 1)), r.uniform(.55, 1.35, n + 1)
ph1, am1 = warp(21, 3); ph2, am2 = warp(24, 9)
fold = lambda p: (.5 - .5 * math.cos(2 * math.pi * p)) ** .8 - .5
cen = Vector((0, .01, 0))
def smo(x): x = min(1, max(0, x)); return x * x * (3 - 2 * x)
pv = []
for i, p in enumerate(verts):
    x, y, z = p; a = math.atan2(y - .01, x) % (2 * math.pi); d = Vector((x, y - .01, 0)); L = d.length or 1; d /= L
    if z < BELT + 1e-4:
        u = (BELT - z) / (BELT - HEM); P1 = ph1(a + .10 * math.sin(3 * a + 1) * u); k = am1[int(P1)] * (1 - (P1 % 1)) + am1[min(21, int(P1) + 1)] * (P1 % 1)
        off = .004 + (.007 + .030 * u ** .8) * k * fold(P1) + .012 * smo(u * 3) + .018 * u
    else:
        u = (z - BELT) / (TOP - BELT); side = -1 if y < .01 else 1
        # folds run up from the belt and lean in towards the nearer shoulder
        P2 = ph2(a); k = am2[int(P2)]
        blouse = .026 * math.exp(-((z - BELT - .035) / .035) ** 2)
        cat = 0
        if side < 0 and z > 1.25:            # the soft scoops under the neck, between the shoulders
            cat = .008 * math.sin((z - 1.25) * 2 * math.pi / .055 + (x / .15) ** 2 * 5.5) * smo((z - 1.25) / .08) * smo((.15 - abs(x)) / .05)
        off = .004 + blouse + .016 * k * fold(P2) * (1 - .75 * smo(u * 1.3)) + cat + .004
    pv.append((x + d.x * off, y + d.y * off, z + (.012 * math.sin(5 * a + 2) * (1 - min(1, (z - HEM) / .1)) if z < HEM + .1 else 0)))
verts = pv
g = St.mesh('chiton', verts, faces)
bpy.context.view_layer.objects.active = g; g.select_set(True)
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')
belt = [45 * NU + i for i in range(NU)]
vg = g.vertex_groups.new(name='pin'); vg.add(sorted(set(shoulder)), 1, 'REPLACE'); vg.add(belt, 1, 'REPLACE')
body.modifiers.new('col', 'COLLISION'); body.collision.thickness_outer = .005; body.collision.cloth_friction = 8
cl = g.modifiers.new('cloth', 'CLOTH'); c = cl.settings; c.vertex_group_mass = 'pin'; c.quality = 6; c.mass = .3
c.tension_stiffness = c.compression_stiffness = 14; c.shear_stiffness = 4; c.bending_stiffness = 1.2; c.air_damping = 4; c.shrink_min = -.02
cl.collision_settings.use_collision = True; cl.collision_settings.distance_min = .004; cl.collision_settings.use_self_collision = False; cl.collision_settings.self_distance_min = .004; cl.collision_settings.collision_quality = 2
END = int(sys.argv[-1]) if sys.argv[-1].isdigit() else 60
cl.point_cache.frame_end = END; t0 = time.time()
for fr in range(1, END + 1): sc.frame_set(fr)
print('sim', time.time() - t0)
e = g.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); out = np.array([x.co[:] for x in e.vertices])
F = [list(p.vertices) for p in g.data.polygons]
np.savez(WORK + 'cloth.npz', verts=out, faces=np.array(F), nu=NU, rows=R, belt=45)
g.modifiers.remove(cl); g.shape_key_clear(); g.data.vertices.foreach_set('co', out.ravel()); g.data.update()
g.data.materials.append(St.mat('c', color=(.8, .79, .77), rough=.9))
St.shot('c0.png', (1.2, -3.6, 1.3), (0, 0, 1.05), 70, (520, 800)); St.shot('c1.png', (.9, -1.2, 1.9), (0, 0, 1.4), 60, (700, 800)); St.shot('c2.png', (-1.6, 3.4, 1.3), (0, 0, 1.05), 70, (520, 800))
