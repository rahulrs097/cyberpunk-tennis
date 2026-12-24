# The 3D players

The sculpted Philosopher and Octopus for Settings > 3D players, loaded by `js/people3d.js` and
built by `tools/players`. Each is one skinned glTF model. Shading is baked into its vertex colours, which are
stored as square roots (`people3d.js` squares them).

- `philosopher.glb`, `philosopher-skin.jpg`: the body, eyes and skin photo come from **MakeHuman**
  (http://www.makehumancommunity.org), released under CC0 1.0 by Data Collection AB, Joel Palmius and Jonas
  Hauquier, taken from the npm package `ara3d-data` 1.4.0. The build reshapes the body to the game's proportions
  and mixes and tints the skin. The tunic, sash, hair, beard, laurel and armour are made by the scripts.
- `octopus.glb`, `octopus-grain.png`, `hair.png`: made by the scripts.
- `philosopher_light.glb`, `octopus_light.glb`: the same with far fewer triangles, for the Smooth and Balanced graphics.
