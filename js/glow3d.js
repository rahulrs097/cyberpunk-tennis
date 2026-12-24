// How the 3D themes' picture is put together (render3d.js, every level but
// Smooth): the scene is drawn into a multisampled target, the glow is made
// from it at a smaller size, and one last pass adds the two together, tone maps
// them and draws the screen.
// three.js's EffectComposer does the same with an extra step: it blends the
// glow back over the multisampled scene and resolves all of that a second
// time. On a phone that is the costliest step of all, as every sample of
// every pixel goes out to memory and back once more. The picture is the same.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// The glow blurs over most of the screen, so one broken pixel (not a number)
// in the scene turned the whole picture black for a frame: Sharp kept
// blinking on a Nothing Phone (4a) (Rahul, 2026-12-24). It takes in only
// real numbers, and nothing brighter than GLOW_TOP.
const GLOW_TOP = 40;
// It is also two to three times coarser than the scene, so it looks four
// times for each of its pixels: with one look, small lights fell between and
// their glow flickered as the camera moved. tap: how far apart (uv).
function glowGuard(pass, tap) {
  const m = pass.materialHighPassFilter, at = 'vec4 texel = texture2D( tDiffuse, vUv );';
  m.uniforms.tap = { value: tap };
  m.fragmentShader = 'uniform vec2 tap;\n' + m.fragmentShader.replace(at, `vec4 texel = vec4( 0.0, 0.0, 0.0, 1.0 );
    for ( int i = 0; i < 4; i ++ ) {
      vec3 c = texture2D( tDiffuse, vUv + tap * vec2( i < 2 ? - 1.0 : 1.0, i == 0 || i == 2 ? - 1.0 : 1.0 ) ).rgb;
      float sum = c.r + c.g + c.b;
      if ( sum > 0.0 && sum < 1e5 ) texel.rgb += 0.25 * clamp( c, 0.0, ${GLOW_TOP.toFixed(1)} );
    }`);
}

// UnrealBloomPass without its last step: the glow is left in `glow`
class Glow extends UnrealBloomPass {
  constructor(w, h) {
    super(new THREE.Vector2(w * 2, h * 2), 0.14, 0.3, 1.2);   // (it starts at half of what it's given)
    glowGuard(this, new THREE.Vector2(0.25 / w, 0.25 / h));
    this.compositeMaterial.uniforms.bloomStrength.value = this.strength;
    this.compositeMaterial.uniforms.bloomRadius.value = this.radius;
  }
  get glow() { return this.renderTargetsHorizontal[0].texture; }
  render(gl, scene) {
    const step = (material, target) => {
      this.fsQuad.material = material;
      gl.setRenderTarget(target);
      this.fsQuad.render(gl);
    };
    this.highPassUniforms.tDiffuse.value = scene;
    step(this.materialHighPassFilter, this.renderTargetBright);
    let from = this.renderTargetBright;
    this.separableBlurMaterials.forEach((m, i) => {
      const across = this.renderTargetsHorizontal[i], down = this.renderTargetsVertical[i];
      m.uniforms.colorTexture.value = from.texture;
      m.uniforms.direction.value = UnrealBloomPass.BlurDirectionX;
      step(m, across);
      m.uniforms.colorTexture.value = across.texture;
      m.uniforms.direction.value = UnrealBloomPass.BlurDirectionY;
      step(m, down);
      from = down;
    });
    step(this.compositeMaterial, this.renderTargetsHorizontal[0]);
  }
}

// { w, h: pixels; samples: edge smoothing; glow: its [width, height], or
// nothing for a picture without }
export class Picture {
  constructor(gl, { w, h, samples, glow }) {
    this.gl = gl;
    // (the glow and the last pass read only colours, so the depth isn't resolved)
    this.scene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples, resolveDepthBuffer: false });
    this.bloom = glow ? new Glow(...glow) : null;
    this.out = new OutputPass();
    this.out.renderToScreen = true;
    if (this.bloom) {
      const at = 'gl_FragColor = texture2D( tDiffuse, vUv );', m = this.out.material;
      m.uniforms.tGlow = { value: this.bloom.glow };
      m.fragmentShader = m.fragmentShader.replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse, tGlow;')
        // (weighed by its own alpha, as UnrealBloomPass blends it)
        .replace(at, `${at}\n vec4 glow = texture2D( tGlow, vUv ); gl_FragColor.rgb += glow.rgb * glow.a;`);
    }
  }
  render(scene, cam) {
    const { gl } = this;
    gl.setRenderTarget(this.scene);
    gl.render(scene, cam);
    if (this.bloom) this.bloom.render(gl, this.scene.texture);
    this.out.render(gl, null, this.scene);
  }
  dispose() {
    this.scene.dispose();
    if (this.bloom) this.bloom.dispose();
    this.out.dispose();
  }
}
