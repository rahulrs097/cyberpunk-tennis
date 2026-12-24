# Reads the CC0 MakeHuman data packs of the npm package ara3d-data ("MHP1": gzip, JSON header, raw arrays)
import gzip, json, struct
import numpy as np
import os
A = os.environ.get('MAKEHUMAN_PACKS', '') + '/'
T = {'Uint32Array': np.uint32, 'Uint16Array': np.uint16, 'Uint8Array': np.uint8, 'Float32Array': np.float32, 'Int16Array': np.int16, 'Int32Array': np.int32, 'Int8Array': np.int8}
def load(f):
    g = gzip.decompress(open(A + f, 'rb').read())
    assert g[:4] == b'MHP1'
    n = struct.unpack('<I', g[4:8])[0]
    h = json.loads(g[8:8 + n])
    base = (8 + n + 3) // 4 * 4
    out = {}
    for a in h['arrays']:
        t = np.dtype(T[a['type']])
        out[a['name']] = np.frombuffer(g, t, a['length'], base + a['offset'])
    return h['meta'], out
if __name__ == '__main__':
    import sys
    for f in sys.argv[1:]:
        m, a = load(f)
        print('==', f)
        for k, v in m.items():
            s = json.dumps(v); print('  meta', k, s[:600])
        for k, v in a.items(): print('  arr', k, v.dtype, v.shape, v[:9], (v.min(), v.max()) if len(v) else '')
