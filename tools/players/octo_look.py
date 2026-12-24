import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from work import WORK
import pickle, numpy as np, stage as St
M = pickle.load(open(WORK + 'octo_m.pkl', 'rb'))['M']; St.reset(); St.light_studio(); w = lambda p: np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)
for m in M:
    o = St.mesh(m['name'], w(m['v']), m['t'].tolist()); a = o.data.color_attributes.new('c', 'FLOAT_COLOR', 'POINT'); a.data.foreach_set('color', np.c_[m['c'] * m['ao'][:, None], np.ones(len(m['v']))].astype(np.float32).ravel()); k = St.mat(m['name'], rough=.28 if m['name'] == 'skin' else .05); n = k.node_tree; q = n.nodes.new('ShaderNodeVertexColor'); q.layer_name = 'c'; b = n.nodes['Principled BSDF']; n.links.new(q.outputs[0], b.inputs['Base Color'])
    if m['name'] == 'glow': n.links.new(q.outputs[0], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 2
    if m['name'] == 'glass': b.inputs['Base Color'].default_value = (.01, .01, .015, 1); [n.links.remove(l) for l in list(n.links) if l.to_socket == b.inputs['Base Color']]
    o.data.materials.append(k)
St.shot('o0.png', (1.2, -4.6, 1.5), (0, 0, 1.0), 60, (700, 800), 16); St.shot('o1.png', (-2.4, 4.2, 1.9), (0, 0, 1.0), 60, (700, 800), 16); St.shot('o2.png', (.9, -1.9, .75), (.15, 0, .75), 60, (700, 800), 16)
