# A neutral test render of the figure in Blender (Cycles CPU, small)
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
import bpy, math, numpy as np
from mathutils import Vector
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene; s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.cycles.samples = 24; s.cycles.use_denoising = True
    s.view_settings.view_transform = 'AgX'
    return s
def mesh(name, v, faces, fuv=None, uvs=None):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(p) for p in v], [], faces); 
    if uvs is not None:
        l = me.uv_layers.new(name='uv'); flat = [i for f in fuv for i in f]
        l.data.foreach_set('uv', np.asarray(uvs)[flat].astype(np.float32).ravel())
    me.update(); o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    me.polygons.foreach_set('use_smooth', [True]*len(me.polygons)); return o
def mat(name, color=(1,1,1), rough=.6, tex=None, alpha=False, metal=0, tint=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; n = m.node_tree; b = n.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if tex:
        t = n.nodes.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(tex, check_existing=True)
        out = t.outputs['Color']
        if tint:
            mx = n.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1
            n.links.new(out, mx.inputs[6]); mx.inputs[7].default_value = (*tint, 1); out = mx.outputs[2]
        n.links.new(out, b.inputs['Base Color'])
        if alpha: n.links.new(t.outputs['Alpha'], b.inputs['Alpha'])
    return m
def light_studio():
    w = bpy.data.worlds.new('w'); bpy.context.scene.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.35, .37, .42, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .6
    for loc, e, s in [((-2, -3, 3.2), 180, 1.2), ((2.5, -1.5, 2), 60, 1.5), ((1, 3, 3), 160, 1)]:
        l = bpy.data.lights.new('a', 'AREA'); l.energy = e; l.size = s; o = bpy.data.objects.new('a', l); o.location = loc
        o.rotation_euler = (Vector((0, 0, 1)) - o.location).to_track_quat('-Z', 'Y').to_euler(); bpy.context.scene.collection.objects.link(o)
def shot(path, eye, at, lens=60, res=(600, 900), samples=None):
    s = bpy.context.scene; c = bpy.data.cameras.new('c'); c.lens = lens; o = bpy.data.objects.new('c', c); s.collection.objects.link(o)
    o.location = eye; o.rotation_euler = (Vector(at) - Vector(eye)).to_track_quat('-Z', 'Y').to_euler(); s.camera = o
    s.render.resolution_x, s.render.resolution_y = res; s.render.filepath = WORK + '' + path
    if samples: s.cycles.samples = samples
    bpy.ops.render.render(write_still=True)
