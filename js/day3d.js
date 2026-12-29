// A TRIAL (not in Settings): Concrete 3D by day, ?day=pm (late afternoon)
// or ?day=noon (midday). The rooftop is baked again with a sun instead of
// the lamps (tools/rooftop-bake/day.py, models/day/), and the players, cars
// and ball are lit by the same sun (js/real3d.js). Rain 3D stays at night.
import * as THREE from 'three';

export const DAY = (/[?&]day=(pm|noon)\b/.exec(location.search) || [])[1] || null;

// el, az: the sun's height and bearing in degrees (az 0 = down the court
// away from the near player, 90 = to his right), as in day.py. sun: its
// light on a surface facing it; sky, deck: the light from above and from
// the ground; dome: the sky from the zenith to the horizon; haze: the fog; ground, props: the bakes' gain
const LOOKS = {
  pm: { el: 17, az: -62, sun: [6.2, 4.2, 2.5], sky: [0.72, 0.74, 0.86], deck: [0.5, 0.4, 0.32],
    dome: ['#2f64b0', '#5f9be0', '#f4bd80', '#ffc070'], haze: 0xb7aa98, fog: 0.0035, city: [1.7, 1.15, 0.72], exposure: 0.95, ground: [6.9, 5.3, 3.7], props: 1.7 },
  noon: { el: 66, az: -30, sun: [5.2, 5.0, 4.6], sky: [0.85, 0.92, 1.05], deck: [0.55, 0.54, 0.52],
    dome: ['#2a63b8', '#4f8fe0', '#a4cdf2', '#d8ecf8'], haze: 0xb9c6d2, fog: 0.0028, city: [1.35, 1.42, 1.5], exposure: 1.0, ground: [4.6, 4.5, 4.3], props: 1.5 },
};
export const LOOK = DAY && LOOKS[DAY];

// towards the sun, in three.js's axes (game x, z up, -y)
export const SUN_DIR = (() => {
  if (!LOOK) return null;
  const el = THREE.MathUtils.degToRad(LOOK.el), az = THREE.MathUtils.degToRad(LOOK.az);
  const gx = Math.sin(az) * Math.cos(el), gy = Math.cos(az) * Math.cos(el), gz = Math.sin(el);
  return new THREE.Vector3(gx, gz, -gy);
})();
