# Building the parked cars

These scripts make `models/cars`. They need Python 3.11 with `bpy` 5.0, `numpy`, `scipy`, `scikit-image` and `pillow`.

    python tools/cars/build.py               # everything, about a minute
    python tools/cars/build.py pic           # only the pictures (or: near, far)
    python tools/cars/quick.py look.png      # a grey look at the shapes (add names for only those)

- `shape.py`: each car's curves (side view, view from above, cross-section, roof) and measurements. Start here to
  change a car or add one.
- `build.py`: the mesh, wheels, mirrors and plates, then the pictures: glass, lamps, panel gaps, grilles.

`js/cars3d.js` parks them in every bay without a covered car. The bake's own box cars only leave their shadows on the
ground: `tools/rooftop-bake/covered_car.py --props` takes them out of `props.glb`.
