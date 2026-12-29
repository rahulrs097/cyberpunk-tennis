# The daytime skyline strip for the Concrete 3D day trial
# (models/day/skyline_day.png) from Poly Haven's Shanghai Riverside HDRI
# (CC0, https://polyhaven.com/a/shanghai_riverside): the towers across the
# river, the same city as the night strip, shrunk to SCALE and repeated
# (mirrored, dimmer and hazier) round the circle. The photo's sky fades out
# towards the top, so the game's own sky shows above it. Same layout as
# skyline_city.py: -4..14 degrees, 4096 x 205.
# Run from the folder that holds shanghai_riverside.jpg (the tonemapped 8K JPG).
import sys
from PIL import Image
import numpy as np
Image.MAX_IMAGE_PIXELS = None
OUT = sys.argv[1] if len(sys.argv) > 1 else 'skyline_day.png'
SCALE = 0.62
im = Image.open('shanghai_riverside.jpg').convert('RGB')
W, H = im.size; pxd = W / 360; hz = H // 2
top = int(hz - 14 / SCALE * pxd); bot = int(hz + 4 / SCALE * pxd)
x0, x1 = 250, 3050          # from past the near lamp mast to before the footbridge
S = im.crop((x0, top, x1, bot))
n0 = x1 - x0; n = int(n0 * SCALE); h = int(S.size[1] * SCALE)
S = np.asarray(S.resize((n, h), Image.LANCZOS)).astype(np.float32) / 255
lat = 14 - np.arange(h) / pxd
# under the far bank (the river, the near railing): haze, the colour of the
# streets below, which render3d.js carries on down (its skirt)
S = np.where((lat < -0.35)[:, None, None], np.array([0.47, 0.51, 0.56], np.float32)[None, None, :], S)
reps = int(np.ceil(W / n)) + 1
far = []
for i in range(reps):
    t = S if i % 2 == 0 else S[:, ::-1]
    far.append(t)
strip = np.concatenate(far, axis=1)[:, :W]
strip = np.roll(strip, int(0.5 * W) - n // 2, axis=1)
alpha = np.clip((14 - lat) / 7, 0, 1)
out = np.dstack([np.clip(strip, 0, 1) * 255, np.repeat(alpha[:, None], W, 1) * 255]).astype(np.uint8)
img = Image.fromarray(out, 'RGBA').resize((4096, 205), Image.LANCZOS)
img.save(OUT, optimize=True)
print('sky colour at the top', (S[:3].reshape(-1, 3).mean(0) * 255).round())
img.convert('RGB').resize((2048, 102)).save('/tmp/dl/skyday_preview.jpg')
