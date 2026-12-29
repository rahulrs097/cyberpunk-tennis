# Daytime lighting for the rooftop bake (a trial: Concrete 3D by day).
# bake.py runs this after the night set-up when DAY is set:
#   DAY=pm    late afternoon: a low warm sun from the left, long shadows
#   DAY=noon  midday: a high white sun, short shadows, blue sky
# Every lamp, the floodlight and the car underglows go off, and the glowing
# things (lamp lenses, neon strips, bulbs) are turned right down.
import math, os, bpy
from mathutils import Vector
DAY = os.environ["DAY"]
P = {
    # sun elevation and azimuth (deg; azimuth 0 = towards +y, the far end, 90 = +x),
    # sun colour and strength, sky colour and strength
    "pm":   dict(el=17, az=-62, sun=(1.0, 0.70, 0.46), sk=4.2, sky=(0.42, 0.48, 0.62), sks=0.55),
    "noon": dict(el=66, az=-30, sun=(1.0, 0.97, 0.92), sk=4.6, sky=(0.40, 0.55, 0.85), sks=0.75),
}[DAY]
for l in bpy.data.lights:
    if l.type in ('SPOT', 'AREA', 'POINT'): l.energy = 0.0
for o in list(bpy.data.objects):
    if o.name.startswith("moonfill"): bpy.data.objects.remove(o, do_unlink=True)
for m in bpy.data.materials:
    if not m.node_tree: continue
    for nd in m.node_tree.nodes:
        if nd.type == 'BSDF_PRINCIPLED':
            s = nd.inputs["Emission Strength"]
            s.default_value = s.default_value * float(os.environ.get("DAY_GLOW", "0.04"))
bg = scn.world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = P["sky"] + (1,)
bg.inputs["Strength"].default_value = P["sks"]
sun = bpy.data.lights.new("sun", 'SUN'); sun.energy = P["sk"]; sun.color = P["sun"]; sun.angle = math.radians(1.2)
el, az = math.radians(P["el"]), math.radians(P["az"])
to_sun = Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)))
so = link(bpy.data.objects.new("sun", sun)); so.rotation_euler = (-to_sun).to_track_quat('-Z', 'Y').to_euler()
print("DAY", DAY, "to sun", tuple(round(v, 3) for v in to_sun))
