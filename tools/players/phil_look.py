import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
import pickle, numpy as np, stage as St, mhp, bpy
D = pickle.load(open(WORK + 'parts.pkl', 'rb')); St.reset(); St.light_studio(); w = lambda p: np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)
def vmat(name, rough, metal=0, em=0):
    m = St.mat(name, rough=rough, metal=metal); n = m.node_tree; a = n.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'c'; b = n.nodes['Principled BSDF']; n.links.new(a.outputs[0], b.inputs['Base Color'])
    if em: n.links.new(a.outputs[0], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = em
    return m
M = {'skin': St.mat('s', tex=mhp.A + 'textures/skin_middleage_caucasian_male_bare.jpg', rough=.5), 'cloth': vmat('c', .9), 'glow': vmat('g', .5, 0, 2), 'leather': vmat('l', .6), 'metal': vmat('m', .3, 1), 'metal2': vmat('m2', .3, 1, .3), 'hair': vmat('h', .5), 'eye': vmat('e', .1)}
for p in D['parts']:
    o = St.mesh(p['name'], w(p['v']), p['f'], p['f'] if p['mat'] == 'skin' else None, p['uv'] if p['mat'] == 'skin' else None); a = o.data.color_attributes.new('c', 'FLOAT_COLOR', 'POINT'); a.data.foreach_set('color', np.c_[p['c'], np.ones(len(p['v']))].astype(np.float32).ravel()); o.data.materials.append(M[p['mat']])
k = sys.argv[-1]
if 'f' in k: St.shot('p0.png', (1.0, -3.8, 1.2), (0, 0, .95), 62, (560, 900))
if 'b' in k: St.shot('p1.png', (-1.8, 3.4, 1.4), (0, 0, .95), 62, (560, 900))
if 'h' in k: St.shot('p2.png', (.45, -1.15, 1.72), (0, 0, 1.66), 75, (700, 900))
if 's' in k: St.shot('p3.png', (1.1, -.1, 1.72), (0, 0, 1.66), 75, (700, 900))
