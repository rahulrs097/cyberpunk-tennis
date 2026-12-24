# Building the Photorealistic players

These scripts make `models/players` (credits are in its README). They need Python 3.11 with `bpy` 5.0, `numpy`,
`scipy`, `scikit-image` and `pillow`, and the CC0 MakeHuman packs from the npm package `ara3d-data` 1.4.0
(`npm pack ara3d-data@1.4.0`, then unpack it).

    MAKEHUMAN_PACKS=<package>/assets tools/players/build.sh <python>

It takes about two minutes, and the same inputs give the same files.

| Script | What it does |
| --- | --- |
| `mhp.py`, `human.py` | Read the MakeHuman packs: morph targets, joints, weights |
| `phil_body.py` | The Philosopher's body, with limbs as long as `js/rig3d.js` has them |
| `phil_cloth.py` | His tunic: a pleated tube left to fall on him as cloth |
| `phil_parts.py` | Sash, belt, greaves, bracer, sandals, hair, beard, laurel, eyes |
| `phil_export.py` | Merges, thins and shades it all, and writes his files |
| `octo.py` | The Octopus's body, grown round the rig's resting tentacles |
| `octo_parts.py` | His colours, suckers, visor, lights, arm band, and his files |
| `export.py` | Shared: thinning, soft shading, the glTF writer |
| `phil_look.py`, `octo_look.py` | Quick studio renders, to check a change |

`phil_export.py` prints `GRIP`, where a racket handle sits in his fists. If the hands change, copy it into
`js/people3d.js`. The tentacle sizes and tips in `octo.py` and `js/people3d.js` must match too.
