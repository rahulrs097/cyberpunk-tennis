# Building the Photorealistic cars

These scripts make `models/cars`. They need Python 3.11 with `bpy` 5.0, `numpy`, `scipy`, `scikit-image` and `pillow`.

    python tools/cars/build.py               # everything, about 40 seconds
    python tools/cars/build.py pic           # only the pictures (or: near, far)
    python tools/cars/quick.py look.png      # a grey look at the three shapes

- `shape.py`: each car's curves (side view, view from above, cross-section, roof) and measurements. Start here to
  change a car or add one.
- `build.py`: the mesh, wheels, mirrors and plates, then the pictures: glass, lamps, panel gaps, grilles.

`js/cars3d.js` parks them where `tools/rooftop-bake` baked its open box cars, and leaves those undrawn.
