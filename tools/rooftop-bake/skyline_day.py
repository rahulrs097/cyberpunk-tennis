# Concrete 3D's daytime view (models/day/skyline.jpg), all the way round the
# roof from LAT0 to LAT1 degrees:
#   above the horizon, Poly Haven's Shanghai Riverside HDRI (CC0,
#     https://polyhaven.com/a/shanghai_riverside): the towers across the river,
#     with mirrored copies round the circle;
#   below it, the streets and roofs that rooftop looks down on, built and lit
#     here in Blender by the same low sun as the court (day.py).
# Usage (needs bpy, Pillow, numpy): python skyline_day.py shanghai_riverside.jpg OUT.jpg [WIDTH] [SAMPLES]
# (the photo is the asset's tonemapped 8K JPG). js/render3d.js (loadSkyline)
# must match LAT0 and LAT1.
import math, os, random, sys
import bpy
import numpy as np
from mathutils import Vector
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from owl_lib import math_, mix, node
PHOTO, OUT = sys.argv[1], sys.argv[2]
WIDTH = int(sys.argv[3]) if len(sys.argv) > 3 else 4096
SAMPLES = int(sys.argv[4]) if len(sys.argv) > 4 else 48
LAT0, LAT1 = -20, 14
STREET = -24.0                       # the street, against the roof (z = 0)
HAZE = (0.62, 0.50, 0.38)            # what the distance fades into (linear)
SUN_EL, SUN_AZ = 17, -62             # as day.py

# ---------------------------------------------------------------- the city below
bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
rng = random.Random(12)
V, F, C, U = [], [], [], []          # corners, faces, colour of each face, is it a wall (its windows)
def quad(a, b, c, d, col, wall):
    n = len(V); V.extend((a, b, c, d)); F.append((n, n + 1, n + 2, n + 3)); C.append(col); U.append(wall)
def box(x, y, w, d, z0, z1, roof, wall, windows=1.0, turn=0.0):
    c, s = math.cos(turn), math.sin(turn)
    p = [(x + u * c - v * s, y + u * s + v * c) for u, v in ((-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2))]
    quad(*[(a, b, z1) for a, b in p], roof, 0.0)
    for i in range(4):
        (a, b), (e, f) = p[i], p[(i + 1) % 4]
        quad((a, b, z0), (e, f, z0), (e, f, z1), (a, b, z1), wall, windows)
def tree(x, y, z, r, col, n):          # a lumpy crown, n corners round
    rings = [[(x + r * k * math.cos(2 * math.pi * i / n) * q, y + r * k * math.sin(2 * math.pi * i / n) * q, z + r * h) for i in range(n) for q in (0.75 + 0.5 * rng.random(),)] for h, k in ((-0.6, 0.6), (-0.1, 1.0), (0.5, 0.8), (0.95, 0.25))]
    for lo, hi in zip(rings, rings[1:]):
        for i in range(n):
            g = 0.75 + 0.5 * rng.random()
            quad(lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i], tuple(v * g for v in col), 0.0)
ROOFS = [(0.30, 0.28, 0.26), (0.38, 0.36, 0.33), (0.24, 0.23, 0.23), (0.34, 0.16, 0.10), (0.42, 0.40, 0.37), (0.17, 0.22, 0.20), (0.30, 0.20, 0.15)]
WALLS = [(0.42, 0.38, 0.33), (0.50, 0.47, 0.42), (0.34, 0.28, 0.24), (0.38, 0.22, 0.16), (0.30, 0.32, 0.34), (0.55, 0.50, 0.42)]
GREEN = (0.05, 0.10, 0.03)
BW, BD, ROAD = 62.0, 46.0, 15.0      # a block, and the road between two
far = 2600
for i in range(-int(far / (BW + ROAD)), int(far / (BW + ROAD)) + 1):
    for j in range(-int(far / (BD + ROAD)), int(far / (BD + ROAD)) + 1):
        bx, by = i * (BW + ROAD) + 9, j * (BD + ROAD) - 4
        dist = math.hypot(bx, by)
        # (our own car park, and the building next door that carries the sign, at either end)
        if dist > far or (abs(bx) < 45 + BW / 2 and abs(by) < 48 + BD / 2): continue
        park = rng.random() < 0.06
        n = 1 if rng.random() < 0.3 else 2
        for k in range(n):
            for m_ in range(1 if rng.random() < 0.4 else 2):
                if park: continue
                w, d = BW / n - 5, (BD - 6 if m_ == 0 and n == 1 else BD / 2 - 4)
                x = bx + (k - (n - 1) / 2) * BW / n; y = by + (0 if d > BD / 2 else (m_ - 0.5) * BD / 2)
                top = min(24 + dist * 0.012, 8 + rng.random() ** 1.6 * (15 if dist < 260 else 30))
                r, wl = rng.choice(ROOFS), rng.choice(WALLS)
                q = 0.8 + 0.4 * rng.random()
                r, wl = tuple(v * q for v in r), tuple(v * q for v in wl)
                box(x, y, w, d, STREET, STREET + top, r, wl)
                if dist > 900: continue
                # what stands on a roof: its edge, stair head, plant, tanks
                for ex, ey, ew, ed in ((0, -d / 2, w, 0.5), (0, d / 2, w, 0.5), (-w / 2, 0, 0.5, d), (w / 2, 0, 0.5, d)):
                    box(x + ex, y + ey, ew, ed, STREET + top, STREET + top + 1.0, wl, wl, 0.0)
                for _ in range(rng.randint(2, 6)):
                    s = 1.2 + rng.random() * 3.5; g = 0.25 + 0.4 * rng.random()
                    box(x + (rng.random() - 0.5) * (w - 6), y + (rng.random() - 0.5) * (d - 6), s, s * (0.6 + rng.random()), STREET + top, STREET + top + 0.8 + 2.2 * rng.random(), (g, g, g), (g, g, g * 0.97), 0.0)
        if dist > 1100: continue
        # trees along the kerbs (and all over a park), and traffic
        for _ in range(60 if park else 14):
            if park: x, y = bx + (rng.random() - 0.5) * BW, by + (rng.random() - 0.5) * BD
            elif rng.random() < 0.5: x, y = bx + (rng.random() - 0.5) * BW, by + rng.choice((-1, 1)) * (BD / 2 + 1)
            else: x, y = bx + rng.choice((-1, 1)) * (BW / 2 + 1), by + (rng.random() - 0.5) * BD
            r_ = 2.0 + 1.8 * rng.random(); g = 0.7 + 0.7 * rng.random()
            col = tuple(v * g for v in GREEN); z = STREET + 3
            tree(x, y, z + r_ * 0.7, r_, col, 8 if dist < 400 else 4)
        for _ in range(7):
            g = rng.choice(((0.6, 0.6, 0.6), (0.08, 0.08, 0.09), (0.35, 0.05, 0.04), (0.5, 0.45, 0.1), (0.1, 0.16, 0.3)))
            if rng.random() < 0.5: box(bx + (rng.random() - 0.5) * BW, by + BD / 2 + ROAD / 2 + rng.choice((-3, 3)), 4.4, 1.9, STREET, STREET + 1.5, g, g, 0.0)
            else: box(bx + BW / 2 + ROAD / 2 + rng.choice((-3, 3)), by + (rng.random() - 0.5) * BD, 1.9, 4.4, STREET, STREET + 1.5, g, g, 0.0)
L_ = 6000
quad((-L_, -L_, STREET), (L_, -L_, STREET), (L_, L_, STREET), (-L_, L_, STREET), (0.085, 0.08, 0.078), 0.0)
me = bpy.data.meshes.new("city"); me.from_pydata(V, [], F); me.update()
at = me.attributes.new("paint", 'FLOAT_COLOR', 'FACE'); at.data.foreach_set("color", [v for c, w in zip(C, U) for v in (*c, w)])
ob = bpy.data.objects.new("city", me); scn.collection.objects.link(ob)
m = bpy.data.materials.new("city"); m.use_nodes = True; me.materials.append(m)
N, L = m.node_tree.nodes, m.node_tree.links
p = N["Principled BSDF"]; p.inputs["Roughness"].default_value = 1.0; p.inputs["Specular IOR Level"].default_value = 0.0
pa = N.new("ShaderNodeAttribute"); pa.attribute_name = "paint"
geo = N.new("ShaderNodeNewGeometry")
xyz = node(N, L, "ShaderNodeSeparateXYZ", {"Vector": geo.outputs["Position"]})
along = math_(N, L, 'ADD', xyz.outputs["X"], xyz.outputs["Y"])
def stripe(v, step, share): return math_(N, L, 'LESS_THAN', math_(N, L, 'FRACT', math_(N, L, 'DIVIDE', v, step)), share)
win = math_(N, L, 'MULTIPLY', math_(N, L, 'MULTIPLY', stripe(along, 2.6, 0.55), stripe(xyz.outputs["Z"], 3.1, 0.5)), pa.outputs["Alpha"])
L.new(mix(N, L, pa.outputs["Color"], (0.05, 0.06, 0.075, 1), math_(N, L, 'MULTIPLY', win, 0.85)), p.inputs["Base Color"])
# the air: everything fades into the haze with distance
dist = N.new("ShaderNodeCameraData").outputs["View Distance"]
fade = math_(N, L, 'SUBTRACT', 1.0, math_(N, L, 'POWER', 2.71828, math_(N, L, 'DIVIDE', dist, -750.0)))
em = N.new("ShaderNodeEmission"); em.inputs["Color"].default_value = HAZE + (1,)
ms = N.new("ShaderNodeMixShader"); L.new(fade, ms.inputs[0]); L.new(p.outputs[0], ms.inputs[1]); L.new(em.outputs[0], ms.inputs[2])
L.new(ms.outputs[0], N["Material Output"].inputs["Surface"])
w = bpy.data.worlds.new("sky"); scn.world = w; w.use_nodes = True
bg = w.node_tree.nodes["Background"]; bg.inputs["Color"].default_value = (0.42, 0.48, 0.62, 1); bg.inputs["Strength"].default_value = 0.55
sun = bpy.data.lights.new("sun", 'SUN'); sun.energy = 4.2; sun.color = (1.0, 0.70, 0.46); sun.angle = math.radians(1)
el, az = math.radians(SUN_EL), math.radians(SUN_AZ)
so = bpy.data.objects.new("sun", sun); scn.collection.objects.link(so)
so.rotation_euler = (-Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)))).to_track_quat('-Z', 'Y').to_euler()
c = bpy.data.cameras.new("round"); c.type = 'PANO'; c.panorama_type = 'EQUIRECTANGULAR'
c.latitude_min, c.latitude_max = math.radians(LAT0), math.radians(1)
c.longitude_min, c.longitude_max = -math.pi, math.pi
c.clip_end = 9000
co = bpy.data.objects.new("round", c); scn.collection.objects.link(co); co.location = (0, 0, 5); co.rotation_euler = (math.pi / 2, 0, 0)
scn.camera = co
scn.render.engine = 'CYCLES'; scn.cycles.samples = SAMPLES; scn.cycles.use_denoising = True; scn.cycles.max_bounces = 3
scn.view_settings.view_transform = 'Standard'
ppd = WIDTH / 360
scn.render.resolution_x, scn.render.resolution_y = WIDTH, round((1 - LAT0) * ppd)
scn.render.image_settings.file_format = 'PNG'
scn.render.filepath = os.path.splitext(OUT)[0] + '_streets.png'
bpy.ops.render.render(write_still=True)
low = np.asarray(Image.open(scn.render.filepath).convert('RGB')).astype(np.float32) / 255
os.remove(scn.render.filepath)

# ---------------------------------------------------------------- the photo above it
Image.MAX_IMAGE_PIXELS = None
im = Image.open(PHOTO).convert('RGB')
W, H = im.size; pxd = W / 360; hz = H // 2
SCALE = 0.62                         # the towers, against life size (as the night strip's)
x0, x1 = 250, 3050                   # from past the near lamp mast to before the footbridge
OUT_OF = [(1375, 1630), *((x - 14, x + 14) for x in (742, 1205, 1703, 2122, 2440))]   # a tree and lamps on the near promenade
EDGE = -0.9                          # the photo's far bank ends here (degrees): below it is the near promenade
S = np.asarray(im.crop((x0, int(hz - LAT1 / SCALE * pxd), x1, int(hz - EDGE * pxd))))
S = S.astype(np.float32)
for a, b in OUT_OF:                  # (the sky either side of a cut is brought together first, so no seam shows)
    a, b, r = a - x0, b - x0, 450
    step = (S[:, b:b + 40].mean(1) - S[:, a - 40:a].mean(1))[: int((LAT1 - 9) / SCALE * pxd)].mean(0) / 2
    left = min(r, a)
    S[:, a - left:a] += step * np.linspace(0, 1, left)[None, :, None]
    S[:, b:b + r] -= step * np.linspace(1, 0, r)[None, :, None]
S = np.delete(S, [i - x0 for a, b in OUT_OF for i in range(a, b)], axis=1)
S = Image.fromarray(np.clip(S, 0, 255).astype(np.uint8)); x1 = x0 + S.size[0]
n = round((x1 - x0) * SCALE * ppd / pxd); h = round(S.size[1] * SCALE * ppd / pxd)
S = np.asarray(S.resize((n, h), Image.LANCZOS)).astype(np.float32) / 255
reps = int(np.ceil(WIDTH / n)) + 1
high = np.concatenate([S if i % 2 == 0 else S[:, ::-1] for i in range(reps)], axis=1)[:, :WIDTH]
# (the seam where the circle closes, behind the near baseline, is blended over)
t = 60; k = np.linspace(0, 1, t)[None, :, None]
high[:, -t:] = high[:, -t:] * (1 - k) + high[:, :t][:, ::-1] * k
high = np.roll(high, WIDTH // 2 - n // 2, axis=1)
# late in the day: warmer, and paler towards the horizon
lat = LAT1 - np.arange(h) / ppd
high = high * np.array([1.12, 0.98, 0.84], np.float32)
haze = np.where(np.array(HAZE) <= 0.0031308, 0, 1.055 * np.array(HAZE) ** (1 / 2.4) - 0.055).astype(np.float32)
k = (0.38 * np.exp(-np.clip(lat, 0, None) / 2.5))[:, None, None]
high = high * (1 - k) + haze * k
out = np.zeros((round((LAT1 - LAT0) * ppd), WIDTH, 3), np.float32)
out[-low.shape[0]:] = low
b = 6                                # the join, blended over a few rows
g = np.clip((h - np.arange(h)) / b, 0, 1)[:, None, None]
out[:h] = high * g + out[:h] * (1 - g)
Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)).save(OUT, quality=88)
print("SKYLINE", out.shape)
