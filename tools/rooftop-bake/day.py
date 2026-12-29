# The rooftop by day, for Concrete 3D (models/day): a late afternoon sun, low
# and warm from the left, instead of the lamps. bake.py runs this after the
# night set-up when DAY=1 is set. The lamp posts and the string lights go (they
# have nothing to do by day: Rahul, 2026-12-29), and the oil stains, whose
# sheen a bake can't hold. Every light is off, and what
# glows (neon strips, bulbs, signs) is turned right down.
# The sun's place must match js/real3d.js (DAY).
import math, os, bpy
from mathutils import Vector
SUN_EL, SUN_AZ = 17, -62   # degrees; azimuth 0 = towards +y, the far end, 90 = +x
SUN, SUN_K = (1.0, 0.70, 0.46), 4.2
SKY, SKY_K = (0.42, 0.48, 0.62), 0.55
for l in bpy.data.lights:
    if l.type in ('SPOT', 'AREA', 'POINT'): l.energy = 0.0
for o in list(bpy.data.objects):
    n = o.name.split('.')[0]
    x, y = o.location[:2]
    # (a ball left lying on the court reads as the one in play)
    if n == "Sphere" and abs(x) < 6 and abs(y) < 12: bpy.data.objects.remove(o, do_unlink=True); continue
    if n.startswith("Lamp") or n in ("moonfill", "Bulb", "Wire", "Plane"): bpy.data.objects.remove(o, do_unlink=True)
for m in bpy.data.materials:
    if not m.node_tree: continue
    for nd in m.node_tree.nodes:
        if nd.type != 'BSDF_PRINCIPLED': continue
        nd.inputs["Emission Strength"].default_value *= 0.04
        nd.inputs["Specular IOR Level"].default_value = 0.0   # (a white sheen on everything, which greyed the court's blue)
bg = scn.world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = SKY + (1,); bg.inputs["Strength"].default_value = SKY_K
sun = bpy.data.lights.new("sun", 'SUN'); sun.energy = SUN_K; sun.color = SUN; sun.angle = math.radians(1.2)
el, az = math.radians(SUN_EL), math.radians(SUN_AZ)
to_sun = Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)))
so = link(bpy.data.objects.new("sun", sun)); so.rotation_euler = (-to_sun).to_track_quat('-Z', 'Y').to_euler()
