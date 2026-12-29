# Rooftop bake (the 3D themes)

Makes `models/rooftop/` (at night, for Rain 3D) and `models/day/` (late
afternoon, for Concrete 3D), the scenery js/render3d.js draws, in the style of three.js's "Littlest Tokyo" example: low-poly shapes
with all their light baked into textures in Blender, so the phone draws them
with no live lights.

- `scene.py` builds the rooftop at night to the game's layout (the court, the
  lamps and their colours, the cars in the game's bays, parapets, stair tower,
  HVAC units). It is `court.py` from the Blender court test, with its render
  step removed.
- `bake.py` adds the clutter (water tank, vending machines, crates, barrels,
  plants, pipes, festoon lights), removes what the game draws itself (net,
  billboard, skyline, moon), then:
  - renders the ground straight down (`ground.png`: x -30..30 m,
    y -21.8..17.8 m) with everything standing on it casting light and shadow,
  - joins everything standing on the roof into one low-poly mesh, bakes its
    diffuse light into one atlas (`props.png`) and exports the mesh
    (`props.glb`, no materials).

Glossy light is left out (roughness 1 everywhere): a bake is seen from every
angle, so only diffuse light holds up.

- `day.py`, run by `bake.py` when `DAY=1` is set, turns it into a late
  afternoon: a low sun instead of the lamps, no lamp posts, string lights or
  oil stains. (`scene.py` also makes the concrete paler and the court a
  deeper blue, so that the ball stands out.)

## Run

Needs Blender's Python module (`pip install bpy`, Python 3.11).

```
python bake.py OUT GROUND_WIDTH_PX PROPS_ATLAS_PX SAMPLES
python bake.py out 4096 4096 64   # what models/rooftop uses (about 40 min on 4 cores)
DAY=1 EXPOSE=9 python bake.py out 4096 4096 32   # what models/day uses
```

Then convert the two PNGs to JPEG (quality ~85) and copy them with
`props.glb` into `models/rooftop/` as `ground.jpg`, `props.jpg`, `props.glb`.
If the ground's extent changes, change `GROUND` in js/render3d.js to match.

## After the bake

```
python decimate.py out/props.glb ../../models/rooftop/props.glb 0.5   # 77k -> 39k triangles, UVs kept
```

Also save half-size copies of the two pictures as `ground_2k.jpg` and
`props_2k.jpg` (quality ~88). The Smooth and Balanced graphics levels load
those: a quarter of the GPU memory.

For `models/day`, the ground gets its cracks last (Blender's are left out by
day: dead straight, they look painted on in the sun). This writes both sizes:

```
python cracks.py out/ground.jpg ../../models/day   # needs numpy, scipy and Pillow
```

And don't run `decimate.py`: copy `props.glb` there and run
`python3 covered_car.py --props ../../models/day` (see car.glb below), which
leaves about 6k triangles.

## skyline.jpg (Concrete 3D's city)

`models/day/skyline.jpg` is the view all round the roof by day, -20..14° at
4096 x 387. Above the horizon it is cut from the **Shanghai Riverside** HDRI
on Poly Haven (https://polyhaven.com/a/shanghai_riverside), licensed CC0,
from its tonemapped 8K JPG; below it, `skyline_day.py` builds and renders the
streets and roofs in the same sunlight:

```
python skyline_day.py shanghai_riverside.jpg ../../models/day/skyline.jpg
```

The sun's place (`SUN_EL`, `SUN_AZ`) is the same in `day.py`,
`skyline_day.py` and js/real3d.js (`DAY`), and LAT0/LAT1 in `skyline_day.py`
match `DAY_BAND` in js/render3d.js. A test checks both.

## skyline_city.png (Rain 3D's skyline)

`models/rooftop/skyline_city.png` is cut from the **Shanghai Bund** HDRI on Poly Haven (https://polyhaven.com/a/shanghai_bund), licensed CC0, using its tonemapped 8K JPG. To remake it, run `skyline_city.py` from the folder that holds `shanghai_bund.jpg`. It is a 360° strip covering latitude -4..14° at 4096 x 205; render3d.js's `buildCity` wraps it on a far band round the court, so if LAT0/LAT1 change, change `NIGHT_BAND` there too. (An earlier Blender-rendered skyline, `skyline.py`, was removed in Dec 2026; it is in git history.)

## car.glb (the covered cars)

The 3D themes park Poly Haven's scanned **Covered Car** (https://polyhaven.com/a/covered_car, CC0) in about a third of the bays (a hash pick); `js/cars3d.js` parks open cars in the rest, and `props.glb` no longer holds the baked ones. To redo it after a new bake, download the 1k glTF and then run:

```
python3 covered_car.py <folder with covered_car_1k.gltf>   # car.glb, car.jpg (colour x AO), car_nor.jpg; strips the baked cars from props.glb (run once per fresh props.glb)
npm i meshoptimizer@0.21.0 && node car_lod.mjs 2000 160    # 12.6k -> ~4.1k triangles (cover, each wheel)
```

`loadCars` in js/render3d.js draws them as one instanced mesh, lit in its shader by the six lamps or the sun (the roof has no live lights).
