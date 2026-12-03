import './style.css';
import * as THREE from 'three';
import GUI from 'lil-gui';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import {
  createConcreteTextures,
  createFloorTextures,
  createBrushedSteelTextures,
  createParkingLinesTexture,
  createFlightTestGridTexture,
} from './textures.js';
import { attachPlanarReflection } from './ReflectiveFloor.js';
import { createMalibuVista, createSunbeamShafts } from './MalibuVista.js';

// Note on coordinate transform from Blender (Z-up) to glTF/Three.js (Y-up):
//   Three.js X =  Blender X   (room length: -16 .. +16; -16 = steel wall, +16 = glass door)
//   Three.js Y =  Blender Z   (height: 0 .. 4.8)
//   Three.js Z = -Blender Y   (room width: -8 .. +8; -8 = window wall, +8 = arched niches wall)

const container = document.getElementById('app');
const loaderEl = document.getElementById('loader');
const loaderFill = document.getElementById('loader-fill');

// Renderer
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'default',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
container.appendChild(renderer.domElement);

// Scene & Camera
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050608);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.25, 120);

// Standard Three.js OrbitControls orbiting the center of the garage
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.16;
controls.enableRotate = true;
controls.enableZoom = true;
controls.enablePan = true;
controls.screenSpacePanning = false; // pan smoothly parallel to the garage floor
controls.rotateSpeed = 1.15;
controls.zoomSpeed = 1.45;
controls.panSpeed = 1.2;
controls.maxPolarAngle = Math.PI * 0.96; // allow tilting all the way up to inspect the ceiling overhead
controls.minPolarAngle = 0.14;
controls.minDistance = 1.5;
controls.maxDistance = 14.0;

// Camera presets (default orbits smoothly around the center of the garage)
const CAMERA_PRESETS = [
  {
    name: 'Center',
    pos: new THREE.Vector3(0.0, 1.75, 4.5),
    target: new THREE.Vector3(0.0, 1.35, 0.0),
    fov: 50,
  },
  {
    name: 'Window Wall',
    pos: new THREE.Vector3(1.2, 1.05, 3.2),
    target: new THREE.Vector3(0.0, 2.05, -6.2),
    fov: 48,
  },
  {
    name: 'Lengthwise',
    pos: new THREE.Vector3(-13.6, 1.15, 0.45),
    target: new THREE.Vector3(14.0, 1.85, 0.0),
    fov: 50,
  },
  {
    name: 'Ramp Entrance',
    pos: new THREE.Vector3(-4.2, 1.35, 1.8),
    target: new THREE.Vector3(-17.5, 1.35, 0.5),
    fov: 46,
  },
  {
    name: 'Glass Door',
    pos: new THREE.Vector3(4.5, 1.25, 2.6),
    target: new THREE.Vector3(15.8, 1.65, -0.6),
    fov: 44,
  },
  {
    name: 'High Bay',
    pos: new THREE.Vector3(-6.2, 4.1, 2.6),
    target: new THREE.Vector3(3.5, 1.15, -4.8),
    fov: 50,
  },
];

let activeCamIdx = 0;
let camLerp = {
  active: false,
  t: 0,
  startPos: new THREE.Vector3(),
  startTarget: new THREE.Vector3(),
  startFov: 46,
  endPos: new THREE.Vector3(),
  endTarget: new THREE.Vector3(),
  endFov: 46,
};

function applyPresetImmediate(idx) {
  const p = CAMERA_PRESETS[idx];
  camera.position.copy(p.pos);
  camera.fov = p.fov;
  camera.updateProjectionMatrix();
  controls.target.copy(p.target);
  controls.update();
  if (planarReflector) {
    planarReflector._initialized = false;
  }
  requestRender();
}

function transitionToPreset(idx) {
  activeCamIdx = idx;
  const p = CAMERA_PRESETS[idx];
  camLerp.active = true;
  camLerp.t = 0;
  camLerp.startPos.copy(camera.position);
  camLerp.startTarget.copy(controls.target);
  camLerp.startFov = camera.fov;
  camLerp.endPos.copy(p.pos);
  camLerp.endTarget.copy(p.target);
  camLerp.endFov = p.fov;
  if (planarReflector) {
    planarReflector._initialized = false;
  }
  requestRender();
}

const urlParams = new URLSearchParams(window.location.search);
const initCam = Math.max(0, Math.min(CAMERA_PRESETS.length - 1, Number(urlParams.get('cam') ?? 0) || 0));

// Cancel transition when user interacts manually & wake render loop on interaction
controls.addEventListener('start', () => {
  camLerp.active = false;
  if (planarReflector) {
    planarReflector._initialized = false;
  }
  requestRender();
});
controls.addEventListener('change', () => {
  if (!isRendering) requestRender();
});

// Post-processing (HDR EffectComposer + 4x MSAA + Bloom + ACES OutputPass + SMAA for razor-sharp HDR edges)
const renderTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
  type: THREE.HalfFloatType,
  samples: Math.min(renderer.capabilities.maxSamples || 4, 4),
});
const composer = new EffectComposer(renderer, renderTarget);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.24, // strength — soft cinematic film halation strictly around light fixtures (> 1.85 HDR)
  0.65, // radius
  1.85  // threshold — completely prevents sun specular on car fenders from blooming into white blobs!
);
composer.addPass(bloomPass);

const outputPass = new OutputPass();
composer.addPass(outputPass);

// Cinematic film color grading (Iron Man 1 subtle cool-teal shadows / warm-gold highlights + soft optical vignette + micro grain)
const FilmGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uEnabled: { value: 1.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uEnabled;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;
      if (uEnabled > 0.5) {
        // Gentle filmic S-curve contrast
        vec3 sCurve = col * col * (3.0 - 2.0 * col);
        col = mix(col, sCurve, 0.18);

        // Subtle Hollywood split-toning: cool teal-slate shadow whisper + warm golden-ivory highlights
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float shadowW = pow(clamp(1.0 - luma * 1.45, 0.0, 1.0), 1.8);
        float hiW = pow(clamp((luma - 0.35) * 1.5, 0.0, 1.0), 1.4);
        col += vec3(-0.010, 0.004, 0.015) * shadowW;
        col += vec3(0.016, 0.007, -0.008) * hiW;

        // Tasteful soft optical lens vignette
        vec2 centered = vUv * 2.0 - 1.0;
        float r2 = dot(centered * vec2(0.82, 0.95), centered * vec2(0.82, 0.95));
        float vig = 1.0 - smoothstep(0.45, 1.48, r2) * 0.22;
        col *= vig;

        // Ultra-fine film grain to eliminate 8-bit banding
        float grain = (hash12(gl_FragCoord.xy) - 0.5) * 0.012;
        col += grain;
      }
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), texel.a);
    }
  `,
};
const filmGradePass = new ShaderPass(FilmGradeShader);
composer.addPass(filmGradePass);

const pr = renderer.getPixelRatio();
const smaaPass = new SMAAPass(window.innerWidth * pr, window.innerHeight * pr);
composer.addPass(smaaPass);

// Group reserved for future car models (with precomputed parking bay transforms)
const carsGroup = new THREE.Group();
carsGroup.name = 'Cars';
scene.add(carsGroup);

// 6 spacious 45-degree parking bays along the slanted window wall (pitch 3.95m, well clear of -X ramp door & slanted wall)
const CAR_BAYS = Array.from({ length: 6 }, (_, idx) => ({
  index: idx,
  position: new THREE.Vector3(-10.4 + (idx + 0.5) * 3.95 - 1.63, 0, -4.92),
  rotationY: -Math.PI * 0.25,
}));

// Expose clean API for adding car models later (automatically enables crisp shadows on added models)
window.showroom = {
  scene,
  camera,
  controls,
  carsGroup,
  CAR_BAYS,
  transitionToPreset,
  requestRender: () => requestRender(),
  updateShadows: () => {
    carsGroup.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    renderer.shadowMap.needsUpdate = true;
    requestRender();
  },
};

// Procedural architectural PBR textures (monumental 5.3m x 3.6m precast concrete slabs — neutral architectural taupe-gray)
const concreteTex = createConcreteTextures({
  size: 1024,
  baseRGB: [132, 124, 112],
  panelsPerTile: 2,
  panelSeams: true,
  tieHoles: false,
  seed: 11,
  roughBase: 0.84,
  normalStrength: 1.5,
});
// Scale 2x2 slab tile (4m UV) to monumental 5.3m wide x 3.6m tall slabs:
//   - Vertical seams align dead-center with each window bay's center mullion (Slab 1 | Slab 2 above, Slab 3 | Slab 4 below)
//   - Single horizontal seam sits cleanly at z = 2.28m (window head height, so zero cut line above the windows!)
for (const t of [concreteTex.map, concreteTex.roughnessMap, concreteTex.normalMap]) {
  t.repeat.set(4.0 / 10.6, 4.0 / 7.2);
  t.offset.set(0.0, 0.5 - (1.0 - 2.28 / 4.0) * (4.0 / 7.2));
}

// Clean seamless monolithic concrete for window pilasters (zero vertical/horizontal cut lines on columns)
const pilasterTex = createConcreteTextures({
  size: 1024,
  baseRGB: [132, 124, 112],
  panelSeams: false,
  tieHoles: false,
  seed: 11,
  roughBase: 0.84,
  normalStrength: 1.0,
});

const ceilingTex = createConcreteTextures({
  size: 1024,
  baseRGB: [142, 136, 126],
  panelsPerTile: 2,
  panelSeams: true,
  tieHoles: false,
  seed: 29,
  roughBase: 0.88,
  normalStrength: 1.1,
});
// Align ceiling slabs (3.2m along X x 3.7m along Y) so every troffer sits dead-center in its own slab
// and every Y-seam hides cleanly underneath the 4 dark ceiling beams!
const ceilYShift = Math.tan(THREE.MathUtils.degToRad(15)) * 5.8;
for (const t of [ceilingTex.map, ceilingTex.roughnessMap, ceilingTex.normalMap]) {
  t.repeat.set(4.0 / 6.4, 4.0 / 7.4);
  t.offset.set(0.25, 0.5 - (1.0 - (1.85 + ceilYShift) / 4.0) * (4.0 / 7.4));
}

const floorTex = createFloorTextures({ size: 1024, seed: 42 });
const steelTex = createBrushedSteelTextures({ size: 512, seed: 88 });
const parkingTex = createParkingLinesTexture();

// Real CC0 brushed aluminum PBR texture set (ambientCG Metal009, 1K)
const texLoader = new THREE.TextureLoader();
function loadTiledTex(url, colorSpace) {
  const t = texLoader.load(url, () => requestRender());
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1.5, 1.5);
  t.anisotropy = 8;
  t.colorSpace = colorSpace;
  return t;
}
const aluminumTex = {
  map: loadTiledTex('assets/textures/aluminum/Metal009_1K-JPG_Color.jpg', THREE.SRGBColorSpace),
  roughnessMap: loadTiledTex('assets/textures/aluminum/Metal009_1K-JPG_Roughness.jpg', THREE.NoColorSpace),
  normalMap: loadTiledTex('assets/textures/aluminum/Metal009_1K-JPG_NormalGL.jpg', THREE.NoColorSpace),
};
// Real CC0 scanned architectural concrete micro-normal & roughness maps (ambientCG Concrete046, 1K)
function loadConcreteScanTex(url) {
  const t = texLoader.load(url, () => requestRender());
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1.25, 1.25);
  t.anisotropy = 8;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
const concreteScanTex = {
  roughnessMap: loadConcreteScanTex('assets/textures/concrete/Concrete046_1K-JPG_Roughness.jpg'),
  normalMap: loadConcreteScanTex('assets/textures/concrete/Concrete046_1K-JPG_NormalGL.jpg'),
};
const floorScanNormal = texLoader.load('assets/textures/concrete/Concrete046_1K-JPG_NormalGL.jpg', () => requestRender());
floorScanNormal.wrapS = floorScanNormal.wrapT = THREE.RepeatWrapping;
floorScanNormal.repeat.set(8.0, 4.0);
floorScanNormal.anisotropy = 8;
floorScanNormal.colorSpace = THREE.NoColorSpace;
const flightGridTex = createFlightTestGridTexture();

// Asset loading
const gltfLoader = new GLTFLoader();
const rgbeLoader = new RGBELoader();
const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();

let planarReflector = null;

// Panoramic Malibu coastline backdrop (ocean, mountains, twinkling night lights) & volumetric sunbeam shafts
const malibuVista = createMalibuVista();
scene.add(malibuVista.mesh);

const sunbeams = createSunbeamShafts();
scene.add(sunbeams.group);

// Real-time directional sunlight streaming through the 5 double-pane windows (4096x4096 crisp shadows, updated on-demand only!)
const sunLight = new THREE.DirectionalLight(0xfff4e2, 4.2);
sunLight.position.set(-8.5, 13.5, -24.0);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(4096, 4096);
sunLight.shadow.camera.left = -19;
sunLight.shadow.camera.right = 19;
sunLight.shadow.camera.top = 12;
sunLight.shadow.camera.bottom = -12;
sunLight.shadow.camera.near = 4;
sunLight.shadow.camera.far = 65;
sunLight.shadow.bias = -0.00012;
sunLight.shadow.normalBias = 0.003;
scene.add(sunLight);
scene.add(sunLight.target);

// Subtle overhead interior shadow-casting key light (points straight down so it never creates an angled double shadow!)
const interiorKeyLight = new THREE.DirectionalLight(0xf6f8ff, 0.55);
interiorKeyLight.position.set(0.0, 5.7, 0.0);
interiorKeyLight.target.position.set(0.0, 0.0, 0.0);
interiorKeyLight.castShadow = true;
interiorKeyLight.shadow.mapSize.set(2048, 2048);
interiorKeyLight.shadow.camera.left = -18;
interiorKeyLight.shadow.camera.right = 18;
interiorKeyLight.shadow.camera.top = 16;
interiorKeyLight.shadow.camera.bottom = -16;
interiorKeyLight.shadow.camera.near = 0.5;
interiorKeyLight.shadow.camera.far = 26;
interiorKeyLight.shadow.bias = -0.0005;
interiorKeyLight.shadow.normalBias = 0.03;
scene.add(interiorKeyLight);
scene.add(interiorKeyLight.target);

// Dynamic daytime coastal sky-bounce fill coming from the -Z windows (0.0 at night so interior stays moody & cinematic!)
const dayBounceLight = new THREE.DirectionalLight(0xdcebff, 0.0);
dayBounceLight.position.set(0.0, 2.5, -14.0);
dayBounceLight.target.position.set(0.0, 3.0, 10.0);
scene.add(dayBounceLight);
scene.add(dayBounceLight.target);

// Shared uniforms for independent left (window wall, z < 0) & right (opposite wall, z > 0) wall-washer lightmap layer
const dlLightMapUniforms = {
  uDownlightMap: { value: null },
  uDownlightWin: { value: 1.45 },
  uDownlightOpp: { value: 1.45 },
};

function attachDownlightLayer(material) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uDownlightMap = dlLightMapUniforms.uDownlightMap;
    shader.uniforms.uDownlightWin = dlLightMapUniforms.uDownlightWin;
    shader.uniforms.uDownlightOpp = dlLightMapUniforms.uDownlightOpp;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPosDL;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vWorldPosDL = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <lightmap_pars_fragment>',
        `#include <lightmap_pars_fragment>
        uniform sampler2D uDownlightMap;
        uniform float uDownlightWin;
        uniform float uDownlightOpp;
        varying vec3 vWorldPosDL;`
      )
      .replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
        #ifdef USE_LIGHTMAP
          vec4 dlMapTexel = texture2D(uDownlightMap, vLightMapUv);
          float dlSideWeight = mix(uDownlightWin, uDownlightOpp, step(0.0, vWorldPosDL.z));
          irradiance += dlMapTexel.rgb * dlSideWeight;
          // Subtle architectural contact AO where walls & pilasters meet the floor (y=0) and ceiling (y=5.8)
          float floorAO = mix(0.80, 1.0, smoothstep(0.0, 0.30, vWorldPosDL.y));
          float ceilAO = mix(0.90, 1.0, smoothstep(5.82, 5.56, vWorldPosDL.y));
          irradiance *= floorAO * ceilAO;
        #endif`
      );
  };
  material.needsUpdate = true;
}
// Material & dynamic light references for lil-gui Lighting & Time controls
const lightRefs = {
  concreteMat: null,
  pilasterMat: null,
  ceilingMat: null,
  floorMat: null,
  steelMat: null,
  rampRoadMat: null,
  trofferMat: null,
  flTubeMat: null,
  downlightMat: null,
  downlightWinMat: null,
  downlightOppMat: null,
  nicheLightMat: null,
  uplightMat: null,
  uplightSpriteMat: null,
  doorGlassMat: null,
  windowGlassMat: null,
  aluminumMat: null,
  shadeMat: null,
  stairLights: [],
  wallWasherLights: [],
};

const lightingParams = {
  hour: 15.0,          // 24-hour clock (0..24): 6:00 Sunrise, 12:30 Noon, 18:30 Malibu Sunset, 22:00 Night
  timeLabel: '15:00',
  sunbeamStrength: 0.75,
  animateOcean: true,  // Live rolling waves (throttled to ~24fps when camera is idle to stay GPU-friendly)
  cinematicGrade: true, // Subtle Iron Man 1 film color grade, optical vignette & micro grain
  downlightsWin: 1.0,  // Group 1a: window-wall row of ceiling wall-washer downlights
  downlightsOpp: 1.0,  // Group 1b: opposite-wall row of ceiling wall-washer downlights
  nicheLights: 1.0,    // Group 2: 6 slanted-wall low-arch niche lights
  troffers: 1.0,       // Group 3: 3 staggered rows of big ceiling troffers
  alcoveTubes: 1.0,    // Group 4: suspended linear fluorescent tubes in the workshop/staircase alcove
  stairLights: 1.0,    // Group 5: stairwell lights only
  backDoorLights: 1.0, // Group 6: +X glazed 4-leaf door, 4x3 window & doorway recess pin-lights
  rampUplights: 1.0,   // Group 7: 28 curved ramp entrance uplights
};

function formatHour(h) {
  const wrapped = ((h % 24) + 24) % 24;
  const hh = Math.floor(wrapped);
  const mm = Math.floor((wrapped - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function applyLightingParams() {
  const dlW = lightingParams.downlightsWin;
  const dlO = lightingParams.downlightsOpp;
  const nl = lightingParams.nicheLights;
  const tr = lightingParams.troffers;
  const fl = lightingParams.alcoveTubes;
  const st = lightingParams.stairLights;
  const bd = lightingParams.backDoorLights;
  const rp = lightingParams.rampUplights;
  const h = lightingParams.hour;
  lightingParams.timeLabel = formatHour(h);
  if (typeof timeLabelCtrl !== 'undefined') timeLabelCtrl.updateDisplay();

  // Compute physical sun arc across the Malibu sky (6:00 sunrise -> 12:30 noon -> 19:00 sunset)
  const dayProgress = (h - 6.0) / 13.0; // 0 at 6:00, 0.5 at 12:30, 1.0 at 19:00
  const rawSin = (h >= 5.2 && h <= 19.8) ? Math.sin(THREE.MathUtils.clamp(dayProgress, -0.06, 1.06) * Math.PI) : -0.65;
  const tod = THREE.MathUtils.clamp((rawSin + 0.12) / 1.02, 0.0, 1.0);

  const day = THREE.MathUtils.smoothstep(tod, 0.30, 0.80);
  const sunset =
    THREE.MathUtils.smoothstep(tod, 0.06, 0.36) *
    (1.0 - THREE.MathUtils.smoothstep(tod, 0.42, 0.80));
  const night = 1.0 - THREE.MathUtils.smoothstep(tod, 0.05, 0.42);
  const sunAmt = Math.min(1.0, day + sunset * 0.85);

  // 0. Malibu vista, streaming directional sunlight, shadows, reflective window glass & sunbeams
  // Let sun elevation drop all the way to -0.45 at night so Bruneton atmosphere goes completely pitch-black after twilight!
  const sunElev = THREE.MathUtils.clamp(rawSin * 0.60, -0.45, 0.60);
  const sunAz = THREE.MathUtils.clamp((h - 12.5) / 6.5, -1.0, 1.0) * 0.65; // sweeps East -> West across windows
  const sunDir = new THREE.Vector3(-Math.sin(sunAz), sunElev, -Math.cos(sunAz)).normalize();
  malibuVista.uniforms.uDayFactor.value = tod;
  malibuVista.uniforms.uSunDir.value.copy(sunDir);

  sunLight.position.set(-Math.sin(sunAz), Math.max(0.08, sunElev), -Math.cos(sunAz)).normalize().multiplyScalar(32.0);
  sunLight.intensity = day * 4.4 + sunset * 3.8;
  sunLight.color.setRGB(
    1.0,
    THREE.MathUtils.lerp(0.60, 0.95, day),
    THREE.MathUtils.lerp(0.30, 0.86, day)
  );
  sunLight.visible = sunLight.intensity > 0.02;
  renderer.shadowMap.needsUpdate = true;

  // Volumetric sunbeam shafts follow sun angle & color, fading out cleanly at night
  sunbeams.group.visible = sunAmt > 0.02 && lightingParams.sunbeamStrength > 0.01;
  sunbeams.uniforms.uOpacity.value = (day * 0.13 + sunset * 0.18) * lightingParams.sunbeamStrength;
  sunbeams.uniforms.uColor.value.setRGB(
    1.0,
    THREE.MathUtils.lerp(0.66, 0.94, day),
    THREE.MathUtils.lerp(0.34, 0.82, day)
  );
  for (let i = 0; i < sunbeams.group.children.length; i++) {
    const beam = sunbeams.group.children[i];
    const tiltOffset = (i % 2 === 0) ? -0.14 : 0.14;
    beam.rotation.y = -sunAz * 0.72;
    beam.rotation.x = Math.PI * (0.52 + sunElev * 0.32) + tiltOffset * 0.35;
  }

  // Reflective window glass: clear with crisp Fresnel glass sheen in daytime, vivid interior reflections at night!
  if (lightRefs.windowGlassMat) {
    lightRefs.windowGlassMat.opacity = THREE.MathUtils.lerp(0.11, 0.24, night);
    lightRefs.windowGlassMat.envMapIntensity = THREE.MathUtils.lerp(2.8, 4.8, night);
    if (lightRefs.windowGlassMat.userData.uNightFactor) {
      lightRefs.windowGlassMat.userData.uNightFactor.value = night;
    }
    if (lightRefs.windowGlassMat.userData.uInteriorBright) {
      lightRefs.windowGlassMat.userData.uInteriorBright.value = Math.max(0.15, 0.65 * tr + 0.35 * dlW);
    }
  }
  filmGradePass.uniforms.uEnabled.value = lightingParams.cinematicGrade ? 1.0 : 0.0;
  // Roller shades: bright sunlit cream in daytime, warm interior-lit cream at night
  if (lightRefs.shadeMat) {
    const shR = THREE.MathUtils.lerp(0.46, 1.48, sunAmt);
    const shG = THREE.MathUtils.lerp(0.40, 1.34, sunAmt);
    const shB = THREE.MathUtils.lerp(0.32, 1.12, sunAmt);
    lightRefs.shadeMat.color.setRGB(shR, shG, shB);
  }

  // Soft daytime coastal sky-bounce + warm golden-hour sunset bounce illuminating the opposite wall & ceiling (0 at night!)
  dayBounceLight.intensity = day * 1.05 + sunset * 0.85;
  dayBounceLight.color.setRGB(
    THREE.MathUtils.lerp(1.0, 0.88, day),
    THREE.MathUtils.lerp(0.58, 0.93, day),
    THREE.MathUtils.lerp(0.30, 1.0, day)
  );
  dayBounceLight.visible = dayBounceLight.intensity > 0.01;

  // Dynamic cinematic film exposure: velvety moody contrast at night, crisp bright dynamic range in Malibu daytime
  renderer.toneMappingExposure = THREE.MathUtils.lerp(0.84, 0.98, sunAmt);

  // Base interior lightmap (troffers + fluorescent tubes + stairs) + independent wall-washer lightmap layer!
  const baseRoomLight = 0.60 * tr + 0.40 * fl;
  // Dynamically scale global environment reflection intensity so cars & metals react naturally to room lights + daylight!
  scene.environmentIntensity = 0.08 + 0.58 * Math.max(baseRoomLight, sunAmt * 0.85, dlW * 0.45);
  if (lightRefs.floorMat) {
    // Rebalance baked lmFloor slightly lower so real-time sunLight & overhead troffer shadows carve deep, crisp contrast under the car!
    lightRefs.floorMat.lightMapIntensity = 1.02 * (0.08 + 0.92 * baseRoomLight);
    lightRefs.floorMat.clearcoat = THREE.MathUtils.lerp(0.06, 0.14, sunAmt);
  }
  if (lightRefs.rampRoadMat) {
    lightRefs.rampRoadMat.lightMapIntensity = 1.35 * (0.10 + 0.90 * (0.50 * fl + 0.35 * rp + 0.15 * tr));
  }
  if (lightRefs.ceilingMat) {
    lightRefs.ceilingMat.lightMapIntensity = 1.95 * (0.10 + 0.90 * (0.60 * tr + 0.40 * fl));
  }
  if (lightRefs.pilasterMat) {
    lightRefs.pilasterMat.lightMapIntensity = 1.85 * (0.10 + 0.90 * baseRoomLight);
  }
  if (lightRefs.concreteMat) {
    lightRefs.concreteMat.lightMapIntensity = 1.85 * (0.10 + 0.90 * baseRoomLight);
  }

  // Group 1a & 1b: Independent window-wall & opposite-wall rows of ceiling downlights (strictly local direct wall-wash!)
  dlLightMapUniforms.uDownlightWin.value = 1.75 * dlW;
  dlLightMapUniforms.uDownlightOpp.value = 1.75 * dlO;
  if (lightRefs.downlightWinMat) {
    lightRefs.downlightWinMat.color.setRGB(2.6 * dlW, 1.75 * dlW, 0.98 * dlW);
  }
  if (lightRefs.downlightOppMat) {
    lightRefs.downlightOppMat.color.setRGB(2.6 * dlO, 1.75 * dlO, 0.98 * dlO);
  }
  if (lightRefs.downlightMat) {
    lightRefs.downlightMat.color.setRGB(2.6 * bd, 1.75 * bd, 0.98 * bd);
  }
  // Group 2: Slanted-wall low-arch niche lights (independent!)
  if (lightRefs.nicheLightMat) {
    lightRefs.nicheLightMat.color.setRGB(1.4 * nl, 1.25 * nl, 1.05 * nl);
  }

  // Group 2: Big ceiling troffers (3 staggered rows) + vertical overhead shadow light
  // Points straight down so it grounds the car chassis with a deep real shadow (stronger at night, subtle in daytime sun)
  interiorKeyLight.intensity = 1.15 * tr * (1.0 - sunAmt * 0.58);
  interiorKeyLight.visible = interiorKeyLight.intensity > 0.03;
  if (lightRefs.trofferMat) {
    lightRefs.trofferMat.color.setRGB(2.05 * tr, 2.25 * tr, 2.15 * tr);
  }

  // Group 3: Alcove suspended fluorescent tubes + anodized silver-white aluminum bounce
  if (lightRefs.flTubeMat) {
    lightRefs.flTubeMat.color.setRGB(2.05 * fl, 2.25 * fl, 2.20 * fl);
  }
  if (lightRefs.aluminumMat) {
    const alumBounce = 0.08 + 0.92 * Math.max(fl, tr * 0.65, st * 0.55, day * 0.55);
    lightRefs.aluminumMat.emissive.setRGB(0.22 * alumBounce, 0.24 * alumBounce, 0.26 * alumBounce);
    lightRefs.aluminumMat.envMapIntensity = 0.45 + 1.05 * alumBounce;
  }

  // Group 4: Staircase lights ONLY
  for (const pl of lightRefs.stairLights) {
    pl.intensity = pl.userData.baseIntensity * st;
  }

  // Group 5: Back glazed doors & 4x3 gridded window (+X end wall — frosted reflective architectural glass!)
  if (lightRefs.doorGlassMat) {
    lightRefs.doorGlassMat.emissive.setRGB(1.45 * bd, 1.18 * bd, 0.82 * bd);
  }

  // Group 7: Ramp entrance uplights (warm-white fixture core + soft halo + tall cool-cyan curved wall shafts)
  if (lightRefs.uplightMat) {
    lightRefs.uplightMat.color.setRGB(2.6 * rp, 2.45 * rp, 2.15 * rp);
  }
  if (lightRefs.uplightSpriteMat) {
    lightRefs.uplightSpriteMat.opacity = Math.min(1.0, 0.92 * rp);
  }
  if (lightRefs.steelMat) {
    lightRefs.steelMat.lightMapIntensity = 2.65 * rp;
  }

  if (planarReflector) {
    planarReflector._initialized = false;
  }
  requestRender();
}

// Setup lil-gui with Time & Sun + Lighting folders
const gui = new GUI({ title: 'Showroom Controls', width: 250 });
const envFolder = gui.addFolder('Time & Sun');
const hourCtrl = envFolder.add(lightingParams, 'hour', 0, 24, 0.05).name('Time (0–24h)').onChange(applyLightingParams);
const timeLabelCtrl = envFolder.add(lightingParams, 'timeLabel').name('Clock').disable();
envFolder.add(lightingParams, 'sunbeamStrength', 0, 1.5, 0.05).name('Sunbeams').onChange(applyLightingParams);
envFolder.add(lightingParams, 'animateOcean').name('Animate Ocean').onChange(() => requestRender());
envFolder.add(lightingParams, 'cinematicGrade').name('Cinematic Grade').onChange(applyLightingParams);
const timePresets = {
  Day: () => { lightingParams.hour = 14.5; hourCtrl.updateDisplay(); applyLightingParams(); },
  Sunset: () => { lightingParams.hour = 18.25; hourCtrl.updateDisplay(); applyLightingParams(); },
  Night: () => { lightingParams.hour = 22.0; hourCtrl.updateDisplay(); applyLightingParams(); },
};
envFolder.add(timePresets, 'Day').name('☀ Malibu Day (14:30)');
envFolder.add(timePresets, 'Sunset').name('🌅 Malibu Sunset (18:15)');
envFolder.add(timePresets, 'Night').name('🌙 Malibu Night (22:00)');
envFolder.open();

const lightingFolder = gui.addFolder('Lighting');
lightingFolder.add(lightingParams, 'downlightsWin', 0, 2.5, 0.05).name('Window Downlights').onChange(applyLightingParams);
lightingFolder.add(lightingParams, 'downlightsOpp', 0, 2.5, 0.05).name('Wall Downlights').onChange(applyLightingParams);
lightingFolder.add(lightingParams, 'nicheLights', 0, 2.5, 0.05).name('Niche Lights').onChange(applyLightingParams);
lightingFolder.add(lightingParams, 'troffers', 0, 2.5, 0.05).name('Ceiling Troffers').onChange(applyLightingParams);
lightingFolder.add(lightingParams, 'alcoveTubes', 0, 2.5, 0.05).name('Fluorescent Tubes').onChange(applyLightingParams);
lightingFolder.add(lightingParams, 'stairLights', 0, 2.5, 0.05).name('Staircase Lights').onChange(applyLightingParams);
lightingFolder.add(lightingParams, 'backDoorLights', 0, 2.5, 0.05).name('Back Door Lights').onChange(applyLightingParams);
lightingFolder.add(lightingParams, 'rampUplights', 0, 2.5, 0.05).name('Ramp Uplights').onChange(applyLightingParams);
lightingFolder.open();

if (urlParams.get('hud') === '0') {
  gui.hide();
}

function setProgress(pct) {
  if (loaderFill) loaderFill.style.width = `${Math.min(100, Math.round(pct))}%`;
}

async function initScene() {
  setProgress(15);

  const [gltf, envTex, lmShell, lmShellDL, lmFloor] = await Promise.all([
    gltfLoader.loadAsync('/assets/garage.glb').then((res) => { setProgress(35); return res; }),
    rgbeLoader.loadAsync('/assets/env_garage.hdr').then((res) => { setProgress(55); return res; }),
    rgbeLoader.loadAsync('/assets/lm_shell.hdr').then((res) => { setProgress(75); return res; }),
    rgbeLoader.loadAsync('/assets/lm_shell_dl.hdr').then((res) => { setProgress(88); return res; }),
    rgbeLoader.loadAsync('/assets/lm_floor.hdr').then((res) => { setProgress(96); return res; }),
  ]);

  // Configure 360 HDR PMREM environment for architectural surfaces & cars (100% real garage environment!)
  envTex.mapping = THREE.EquirectangularReflectionMapping;
  const envRT = pmrem.fromEquirectangular(envTex);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.65;
  envTex.dispose();

  // Configure Cycles baked HDR irradiance lightmaps (use uv1 = TEXCOORD_1, flipY = false for glTF)
  for (const lm of [lmShell, lmShellDL, lmFloor]) {
    lm.flipY = false;
    lm.channel = 1;
    lm.minFilter = THREE.LinearFilter;
    lm.magFilter = THREE.LinearFilter;
    lm.generateMipmaps = false;
    lm.needsUpdate = true;
  }
  dlLightMapUniforms.uDownlightMap.value = lmShellDL;

  // Upgrade every mesh/material in garage.glb to ultra-realistic PBR + Cycles lightmaps
  gltf.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    const matName = (obj.material?.name || '').toLowerCase();
    const objName = obj.name.toLowerCase();

    // Ensure uv1 exists for lightmapped meshes
    const hasUV1 = !!obj.geometry.attributes.uv1;

    if (objName.startsWith('floor') && matName === 'floor') {
      const floorMat = new THREE.MeshPhysicalMaterial({
        name: 'floor_pbr',
        color: new THREE.Color(0xffffff),
        map: floorTex.map,
        roughnessMap: floorTex.roughnessMap,
        normalMap: floorScanNormal,
        normalScale: new THREE.Vector2(0.32, 0.32),
        roughness: 1.0,
        metalness: 0.03,
        clearcoat: 0.08,
        clearcoatRoughness: 0.52,
        envMapIntensity: 0.16,
        lightMap: hasUV1 ? lmFloor : null,
        lightMapIntensity: 1.35,
      });

      obj.material = floorMat;
      obj.receiveShadow = true;
      lightRefs.floorMat = floorMat;
      planarReflector = attachPlanarReflection(obj, floorMat, {
        resolution: 384,
        strength: 0.22,
      });

      // Add subtle painted yellow parking bay stripes overlay (matching reference image 5)
      const linesGeom = obj.geometry.clone();
      // Copy uv1 -> uv so parkingTex maps 0..1 across the entire floor
      if (linesGeom.attributes.uv1) {
        linesGeom.setAttribute('uv', linesGeom.attributes.uv1);
      }
      const linesMat = new THREE.MeshBasicMaterial({
        map: parkingTex,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const linesMesh = new THREE.Mesh(linesGeom, linesMat);
      linesMesh.position.y = 0.002;
      linesMesh.name = 'ParkingLines';
      scene.add(linesMesh);

      // Tony Stark's iconic raised 3.2cm-thick square 6x6 flight-test metal grid pad with 45-deg beveled aluminum ramp trim!
      const gridW = 4.5;
      const gridD = 4.5;
      const gridH = 0.032; // 3.2cm solid platform thickness (matching Iron Man 1 flight-test close-up!)
      const bevelW = 0.085;
      const gridGroup = new THREE.Group();
      gridGroup.name = 'FlightTestGrid';
      gridGroup.position.set(-2.0, 0.0, 1.6);

      const gridTopMat = new THREE.MeshPhysicalMaterial({
        name: 'flight_test_grid_pbr',
        color: new THREE.Color(0xffffff),
        map: flightGridTex.map,
        roughnessMap: flightGridTex.roughnessMap,
        normalMap: flightGridTex.normalMap,
        normalScale: new THREE.Vector2(0.42, 0.42),
        roughness: 0.90,
        metalness: 0.62,
        clearcoat: 0.16,
        clearcoatRoughness: 0.36,
        envMapIntensity: 1.15,
      });
      const gridRimMat = new THREE.MeshStandardMaterial({
        name: 'flight_test_rim_pbr',
        color: new THREE.Color(0xb8c2cc),
        map: aluminumTex.map,
        roughnessMap: aluminumTex.roughnessMap,
        normalMap: aluminumTex.normalMap,
        normalScale: new THREE.Vector2(0.18, 0.18),
        roughness: 0.42,
        metalness: 0.72,
        envMapIntensity: 1.15,
      });

      // Solid raised 3.2cm platform deck (top face = gridTopMat, vertical sides = gridRimMat)
      const deckGeom = new THREE.BoxGeometry(gridW, gridH, gridD);
      const deckMesh = new THREE.Mesh(deckGeom, [
        gridRimMat, gridRimMat, gridTopMat, gridRimMat, gridRimMat, gridRimMat,
      ]);
      deckMesh.position.y = gridH * 0.5;
      deckMesh.castShadow = true;
      deckMesh.receiveShadow = true;
      gridGroup.add(deckMesh);

      // Mitered 4-sided beveled brushed-aluminum perimeter ramp skirt (CCW outward/upward normals, slopes 3.2cm -> floor)
      const hw = gridW * 0.5;
      const hd = gridD * 0.5;
      const ow = hw + bevelW;
      const od = hd + bevelW;
      const skirtVerts = new Float32Array([
        // +Z front bevel
        -hw, gridH,  hd,  -ow, 0.0,  od,   ow, 0.0,  od,
        -hw, gridH,  hd,   ow, 0.0,  od,   hw, gridH,  hd,
        // -Z back bevel
         hw, gridH, -hd,   ow, 0.0, -od,  -ow, 0.0, -od,
         hw, gridH, -hd,  -ow, 0.0, -od,  -hw, gridH, -hd,
        // +X right bevel
         hw, gridH,  hd,   ow, 0.0,  od,   ow, 0.0, -od,
         hw, gridH,  hd,   ow, 0.0, -od,   hw, gridH, -hd,
        // -X left bevel
        -hw, gridH, -hd,  -ow, 0.0, -od,  -ow, 0.0,  od,
        -hw, gridH, -hd,  -ow, 0.0,  od,  -hw, gridH,  hd,
      ]);
      const skirtUvs = new Float32Array([
        0, 0, 0, 1, 6, 1,   0, 0, 6, 1, 6, 0,
        0, 0, 0, 1, 6, 1,   0, 0, 6, 1, 6, 0,
        0, 0, 0, 1, 6, 1,   0, 0, 6, 1, 6, 0,
        0, 0, 0, 1, 6, 1,   0, 0, 6, 1, 6, 0,
      ]);
      const skirtGeom = new THREE.BufferGeometry();
      skirtGeom.setAttribute('position', new THREE.BufferAttribute(skirtVerts, 3));
      skirtGeom.setAttribute('uv', new THREE.BufferAttribute(skirtUvs, 2));
      skirtGeom.computeVertexNormals();
      const skirtMesh = new THREE.Mesh(skirtGeom, gridRimMat);
      skirtMesh.castShadow = true;
      skirtMesh.receiveShadow = true;
      gridGroup.add(skirtMesh);

      scene.add(gridGroup);
      return;
    }

    if (matName === 'concrete' || matName === 'pilaster') {
      const texSet = matName === 'pilaster' ? pilasterTex : concreteTex;
      obj.material = new THREE.MeshStandardMaterial({
        name: `${matName}_pbr`,
        color: new THREE.Color(0xffffff),
        map: texSet.map,
        roughnessMap: concreteScanTex.roughnessMap,
        normalMap: concreteScanTex.normalMap,
        normalScale: new THREE.Vector2(0.48, 0.48),
        roughness: 0.96,
        metalness: 0.0,
        envMapIntensity: 0.06,
        lightMap: hasUV1 ? lmShell : null,
        lightMapIntensity: 1.70,
        shadowSide: THREE.DoubleSide,
      });
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (hasUV1) attachDownlightLayer(obj.material);
      if (matName === 'concrete') lightRefs.concreteMat = obj.material;
      else lightRefs.pilasterMat = obj.material;
      return;
    }

    if (matName === 'ceiling') {
      obj.material = new THREE.MeshStandardMaterial({
        name: 'ceiling_pbr',
        color: new THREE.Color(0xffffff),
        map: ceilingTex.map,
        roughnessMap: concreteScanTex.roughnessMap,
        normalMap: concreteScanTex.normalMap,
        normalScale: new THREE.Vector2(0.40, 0.40),
        roughness: 0.96,
        metalness: 0.0,
        envMapIntensity: 0.05,
        lightMap: hasUV1 ? lmShell : null,
        lightMapIntensity: 2.0,
        shadowSide: THREE.DoubleSide,
      });
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (hasUV1) attachDownlightLayer(obj.material);
      lightRefs.ceilingMat = obj.material;
      return;
    }

    if (matName === 'ramp_road') {
      obj.material = new THREE.MeshStandardMaterial({
        name: 'ramp_road_pbr',
        color: new THREE.Color(0xffffff),
        map: floorTex.map,
        roughnessMap: floorTex.roughnessMap,
        normalMap: floorTex.normalMap,
        normalScale: new THREE.Vector2(0.26, 0.26),
        roughness: 1.0,
        metalness: 0.03,
        envMapIntensity: 0.14,
        lightMap: hasUV1 ? lmShell : null,
        lightMapIntensity: 1.35,
      });
      obj.receiveShadow = true;
      lightRefs.rampRoadMat = obj.material;
      return;
    }

    if (matName === 'steel') {
      obj.material = new THREE.MeshStandardMaterial({
        name: 'steel_pbr',
        color: new THREE.Color(0xa6b2bc),
        map: steelTex.map,
        roughnessMap: steelTex.roughnessMap,
        normalMap: steelTex.normalMap,
        normalScale: new THREE.Vector2(0.04, 0.04),
        roughness: 0.72,
        metalness: 0.22,
        envMapIntensity: 0.14,
        lightMap: hasUV1 ? lmShell : null,
        lightMapIntensity: 2.65,
      });
      obj.castShadow = true;
      obj.receiveShadow = true;
      lightRefs.steelMat = obj.material;
      return;
    }

    if (matName === 'beam' || matName === 'plinth') {
      obj.material = new THREE.MeshStandardMaterial({
        name: `${matName}_pbr`,
        color: matName === 'beam' ? new THREE.Color(0x141619) : new THREE.Color(0x1b1d21),
        roughness: 0.42,
        metalness: 0.65,
        envMapIntensity: 0.55,
        lightMap: hasUV1 ? lmShell : null,
        lightMapIntensity: 0.9,
        shadowSide: THREE.DoubleSide,
      });
      obj.castShadow = true;
      obj.receiveShadow = true;
      return;
    }

    if (matName === 'frame') {
      obj.material = new THREE.MeshStandardMaterial({
        name: 'frame_pbr',
        color: new THREE.Color(0x111317),
        roughness: 0.34,
        metalness: 0.78,
        envMapIntensity: 0.7,
        shadowSide: THREE.DoubleSide,
      });
      obj.castShadow = true;
      obj.receiveShadow = true;
      return;
    }

    if (matName === 'aluminum') {
      // Real CC0 brushed silver-white anodized aluminum PBR texture (ambientCG Metal009)
      obj.material = new THREE.MeshStandardMaterial({
        name: 'aluminum_pbr',
        color: new THREE.Color(0xf4f8fc),
        emissive: new THREE.Color(0x3a4045),
        map: aluminumTex.map,
        roughnessMap: aluminumTex.roughnessMap,
        normalMap: aluminumTex.normalMap,
        normalScale: new THREE.Vector2(0.28, 0.28),
        roughness: 0.92,
        metalness: 0.40,
        envMapIntensity: 1.45,
        shadowSide: THREE.DoubleSide,
      });
      obj.castShadow = true;
      obj.receiveShadow = true;
      lightRefs.aluminumMat = obj.material;
      return;
    }

    if (matName === 'stair_glass') {
      // Crystal-clear architectural plate glass (premultipliedAlpha eliminates milky diffuse fog while keeping crisp Fresnel reflections!)
      obj.material = new THREE.MeshPhysicalMaterial({
        name: 'stair_glass_pbr',
        color: new THREE.Color(0x0a1414),
        transparent: true,
        premultipliedAlpha: true,
        opacity: 0.05,
        roughness: 0.02,
        metalness: 0.0,
        ior: 1.52,
        reflectivity: 1.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        envMapIntensity: 2.2,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      return;
    }

    // Transparent reflective architectural window glass (clear ocean view + unmistakable glossy glass Fresnel sheen & interior reflections!)
    if (matName === 'daylight') {
      const winGlassMat = new THREE.MeshPhysicalMaterial({
        name: 'window_glass_pbr',
        color: new THREE.Color(0x0b1620),
        transparent: true,
        premultipliedAlpha: true,
        opacity: 0.11,
        roughness: 0.015,
        metalness: 0.0,
        ior: 1.52,
        reflectivity: 1.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.015,
        envMapIntensity: 3.0,
        depthWrite: false,
      });
      const uNightFactor = { value: 0.0 };
      const uInteriorBright = { value: 1.0 };
      winGlassMat.userData.uNightFactor = uNightFactor;
      winGlassMat.userData.uInteriorBright = uInteriorBright;
      winGlassMat.onBeforeCompile = (shader) => {
        shader.uniforms.uNightFactor = uNightFactor;
        shader.uniforms.uInteriorBright = uInteriorBright;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vGlassWorldPos;
            varying vec3 vGlassWorldNormal;`
          )
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
            vGlassWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
            vGlassWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform float uNightFactor;
            uniform float uInteriorBright;
            varying vec3 vGlassWorldPos;
            varying vec3 vGlassWorldNormal;`
          )
          .replace(
            '#include <dithering_fragment>',
            `#include <dithering_fragment>
            vec3 gV = normalize(cameraPosition - vGlassWorldPos);
            vec3 gN = normalize(vGlassWorldNormal);
            float ndotv = clamp(abs(dot(gN, gV)), 0.0, 1.0);
            float fresnel = pow(1.0 - ndotv, 2.8);

            // Subtle diagonal glossy architectural glass sheen + crisp interior ceiling light reflections
            float diag = sin((vGlassWorldPos.x * 0.42 + vGlassWorldPos.y * 0.85) + dot(gV, vec3(2.8, 1.2, 0.0)));
            float sheenBand = smoothstep(0.45, 0.98, diag) * 0.14;
            // Subtle reflected ceiling troffer patches visible in the glass (stronger at night, soft ghost in daytime)
            vec3 reflDir = reflect(-gV, normalize(gN + vec3(0.0, 0.35, 0.0)));
            float trofGridX = smoothstep(0.76, 0.95, cos((vGlassWorldPos.x + reflDir.x * 4.5) * 0.98));
            float trofGridY = smoothstep(0.55, 0.88, sin((vGlassWorldPos.y + reflDir.y * 2.2) * 1.4));
            float trofRefl = trofGridX * trofGridY * uInteriorBright * mix(0.11, 0.42, uNightFactor);

            vec3 glassTint = mix(vec3(0.76, 0.90, 0.98), vec3(0.88, 0.95, 1.0), uNightFactor);
            vec3 glassSpec = glassTint * (fresnel * mix(0.28, 0.52, uNightFactor) + sheenBand * (0.35 + 0.65 * fresnel))
                           + vec3(0.92, 0.97, 1.0) * trofRefl;
            gl_FragColor.rgb += glassSpec;
            gl_FragColor.a = clamp(gl_FragColor.a + fresnel * 0.24 + trofRefl * 0.35, 0.0, 0.85);`
          );
      };
      obj.material = winGlassMat;
      obj.castShadow = false;
      obj.renderOrder = 3;
      lightRefs.windowGlassMat = winGlassMat;
      return;
    }

    if (matName === 'shade') {
      obj.material = new THREE.MeshBasicMaterial({
        name: 'shade_emit',
        color: new THREE.Color(1.48, 1.34, 1.10),
        toneMapped: true,
        shadowSide: THREE.DoubleSide,
      });
      obj.castShadow = true;
      lightRefs.shadeMat = obj.material;
      return;
    }

    if (matName === 'troffer') {
      obj.material = new THREE.MeshBasicMaterial({
        name: 'troffer_emit',
        color: new THREE.Color(2.05, 2.25, 2.15),
        toneMapped: true,
      });
      lightRefs.trofferMat = obj.material;
      return;
    }

    if (matName === 'fl_tube') {
      obj.material = new THREE.MeshBasicMaterial({
        name: 'fl_tube_emit',
        color: new THREE.Color(2.05, 2.25, 2.20),
        toneMapped: true,
      });
      lightRefs.flTubeMat = obj.material;
      return;
    }

    if (matName === 'downlight' || matName === 'downlight_win' || matName === 'downlight_opp') {
      obj.material = new THREE.MeshBasicMaterial({
        name: `${matName}_emit`,
        color: new THREE.Color(2.6, 1.75, 0.98),
        toneMapped: true,
      });
      if (matName === 'downlight_win') lightRefs.downlightWinMat = obj.material;
      else if (matName === 'downlight_opp') lightRefs.downlightOppMat = obj.material;
      else lightRefs.downlightMat = obj.material;
      return;
    }

    if (matName === 'niche_light') {
      obj.material = new THREE.MeshBasicMaterial({
        name: 'niche_light_emit',
        color: new THREE.Color(2.6, 2.45, 2.15),
        toneMapped: true,
      });
      lightRefs.nicheLightMat = obj.material;
      return;
    }

    if (matName === 'uplight') {
      obj.material = new THREE.MeshBasicMaterial({
        name: 'uplight_emit',
        color: new THREE.Color(1.8, 2.2, 2.5),
        toneMapped: true,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      obj.position.y += 0.015;
      lightRefs.uplightMat = obj.material;

      // Add rock-steady camera-facing soft glow sprites at each ramp uplight so grazing angles never sub-pixel flicker
      const glowCanvas = document.createElement('canvas');
      glowCanvas.width = glowCanvas.height = 64;
      const gctx = glowCanvas.getContext('2d');
      const grad = gctx.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0.0, 'rgba(255, 250, 232, 1.0)');
      grad.addColorStop(0.32, 'rgba(235, 242, 245, 0.72)');
      grad.addColorStop(0.68, 'rgba(175, 215, 232, 0.24)');
      grad.addColorStop(1.0, 'rgba(140, 195, 225, 0.0)');
      gctx.fillStyle = grad;
      gctx.fillRect(0, 0, 64, 64);
      const glowTex = new THREE.CanvasTexture(glowCanvas);
      const spriteMat = new THREE.SpriteMaterial({
        map: glowTex,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      lightRefs.uplightSpriteMat = spriteMat;

      // Compute centroid of each uplight quad (6 indices or 4 verts per quad)
      const posAttr = obj.geometry.attributes.position;
      const idxAttr = obj.geometry.index;
      const seen = [];
      const count = idxAttr ? idxAttr.count : posAttr.count;
      for (let i = 0; i < count; i += 6) {
        let cx = 0, cy = 0, cz = 0;
        const n = Math.min(6, count - i);
        for (let j = 0; j < n; j++) {
          const vi = idxAttr ? idxAttr.getX(i + j) : i + j;
          cx += posAttr.getX(vi);
          cy += posAttr.getY(vi);
          cz += posAttr.getZ(vi);
        }
        cx /= n; cy /= n; cz /= n;
        if (!seen.some((p) => (p.x - cx) ** 2 + (p.z - cz) ** 2 < 0.04)) {
          seen.push(new THREE.Vector3(cx, cy + 0.035, cz));
        }
      }
      for (const p of seen) {
        const sp = new THREE.Sprite(spriteMat);
        sp.position.copy(p);
        sp.scale.set(0.22, 0.18, 1.0);
        scene.add(sp);
      }
      return;
    }

    if (matName === 'doorglass') {
      // Frosted architectural glass with glossy clearcoat outer face & interior HDR reflections (never looks like flat paper!)
      obj.material = new THREE.MeshPhysicalMaterial({
        name: 'doorglass_pbr',
        color: new THREE.Color(0x181c22),
        emissive: new THREE.Color(1.45, 1.18, 0.82),
        emissiveIntensity: 1.0,
        roughness: 0.16,
        metalness: 0.05,
        ior: 1.52,
        reflectivity: 1.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.8,
      });
      lightRefs.doorGlassMat = obj.material;
      return;
    }

    if (matName === 'floor_led') {
      obj.visible = false;
    }
  });

  scene.add(gltf.scene);

  // Watertight dark under-apron slab beneath the -X curved ramp entrance so zero ocean sliver ever peeks through!
  const rampSealGeom = new THREE.PlaneGeometry(6.0, 12.0);
  rampSealGeom.rotateX(-Math.PI / 2);
  const rampSealMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x16181a),
    roughness: 0.92,
    metalness: 0.02,
  });
  const rampSealMesh = new THREE.Mesh(rampSealGeom, rampSealMat);
  rampSealMesh.position.set(-18.2, -0.012, 0.2);
  rampSealMesh.receiveShadow = true;
  scene.add(rampSealMesh);

  // Real-time shadow-casting warm stairwell shaft light (casts crisp shadows of floating steps, handrail & mullions!)
  const stairLightConfigs = [
    { pos: [7.1, 3.7, 13.8], color: 0xffce88, intensity: 22, distance: 14 },
  ];
  for (const cfg of stairLightConfigs) {
    const pl = new THREE.PointLight(cfg.color, cfg.intensity, cfg.distance, 1.8);
    pl.position.set(...cfg.pos);
    pl.castShadow = true;
    pl.shadow.mapSize.set(1024, 1024);
    pl.shadow.camera.near = 0.2;
    pl.shadow.camera.far = 14;
    pl.shadow.bias = -0.0012;
    pl.shadow.normalBias = 0.035;
    pl.userData.baseIntensity = cfg.intensity;
    scene.add(pl);
    lightRefs.stairLights.push(pl);
  }

  applyLightingParams();

  setProgress(100);
  if (urlParams.get('instant') === '1') {
    if (loaderEl) loaderEl.style.display = 'none';
  } else {
    setTimeout(() => loaderEl?.classList.add('hidden'), 150);
  }
}

// Keyboard shortcuts: 1-6 camera presets, H toggle lil-gui
window.addEventListener('keydown', (e) => {
  if (e.key >= '1' && e.key <= '6') {
    transitionToPreset(Number(e.key) - 1);
  } else if (e.key === 'h' || e.key === 'H') {
    if (gui._hidden) gui.show();
    else gui.hide();
  }
});

// Resize handling
window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const dpr = renderer.getPixelRatio();
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.resolution.set(w, h);
  smaaPass.setSize(w * dpr, h * dpr);
  if (planarReflector) {
    planarReflector._initialized = false;
  }
  requestRender();
});

// Pause rendering when tab is hidden; redraw once when visible again
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    requestRender();
  }
});

// Smoothly constrain OrbitControls inside the garage without fighting its spherical damping
const _rayDir = new THREE.Vector3();
function updateOrbitBounds() {
  controls.target.x = THREE.MathUtils.clamp(controls.target.x, -13.5, 13.5);
  controls.target.y = THREE.MathUtils.clamp(controls.target.y, 0.35, 4.4);
  controls.target.z = THREE.MathUtils.clamp(controls.target.z, -5.4, 5.4);

  _rayDir.subVectors(camera.position, controls.target);
  const dist = _rayDir.length();
  if (dist < 1e-4) return;
  _rayDir.divideScalar(dist);

  // Inner room bounds (parallel \ \ 15-deg walls: window wall leans outward to -Z, right wall has lower alcove)
  const maxZNeg = 6.4;
  const maxZPos = camera.position.y < 2.4
    ? (camera.position.x > 4.2 ? 11.4 : 12.8)
    : 6.35 - Math.tan(THREE.MathUtils.degToRad(15)) * Math.max(camera.position.y, controls.target.y);
  const minB = [-15.2, 0.25, -maxZNeg];
  const maxB = [15.2, 5.4, maxZPos];
  const orig = [controls.target.x, controls.target.y, controls.target.z];
  const dir = [_rayDir.x, _rayDir.y, _rayDir.z];

  let tWall = 14.0;
  for (let i = 0; i < 3; i++) {
    if (dir[i] > 1e-5) {
      tWall = Math.min(tWall, (maxB[i] - orig[i]) / dir[i]);
    } else if (dir[i] < -1e-5) {
      tWall = Math.min(tWall, (minB[i] - orig[i]) / dir[i]);
    }
  }
  controls.maxDistance = Math.max(controls.minDistance, tWall);
}

// On-demand render loop: renders at up to 60fps only while camera/GUI is active, 0% GPU when idle
const clock = new THREE.Clock();
const _prevCamPos = new THREE.Vector3();
const _prevTarget = new THREE.Vector3();
let rafId = null;
let isRendering = false;
let isInteracting = false;
let lastRenderTime = 0;
const ACTIVE_FRAME_MS = 1000 / 60;
const IDLE_OCEAN_FRAME_MS = 1000 / 24;

function requestRender() {
  if (document.hidden || rafId !== null) return;
  rafId = requestAnimationFrame(renderFrame);
}

function renderFrame(now) {
  rafId = null;
  if (document.hidden) return;

  const minInterval = (camLerp.active || isInteracting) ? ACTIVE_FRAME_MS : IDLE_OCEAN_FRAME_MS;
  if (now - lastRenderTime < minInterval - 1) {
    rafId = requestAnimationFrame(renderFrame);
    return;
  }
  lastRenderTime = now;

  isRendering = true;
  const dt = Math.min(clock.getDelta(), 0.1);
  if (lightingParams.animateOcean) {
    malibuVista.uniforms.uTime.value += dt * 0.62;
  }
  _prevCamPos.copy(camera.position);
  _prevTarget.copy(controls.target);

  if (camLerp.active) {
    camLerp.t = Math.min(1, camLerp.t + dt * 1.45);
    const ease = 1 - Math.pow(1 - camLerp.t, 3);
    camera.position.lerpVectors(camLerp.startPos, camLerp.endPos, ease);
    controls.target.lerpVectors(camLerp.startTarget, camLerp.endTarget, ease);
    camera.fov = THREE.MathUtils.lerp(camLerp.startFov, camLerp.endFov, ease);
    camera.updateProjectionMatrix();
    if (camLerp.t >= 1) camLerp.active = false;
  } else {
    updateOrbitBounds();
  }

  controls.update();
  isRendering = false;

  // Keep animating only while preset transition, OrbitControls damping, or live ocean waves are active
  const moved =
    camera.position.distanceToSquared(_prevCamPos) > 1e-7 ||
    controls.target.distanceToSquared(_prevTarget) > 1e-7;
  isInteracting = moved;

  // Skip re-rendering the planar floor reflection when the camera is stationary (saves ~40% GPU during idle ocean waves!)
  if (planarReflector && (moved || camLerp.active || !planarReflector._initialized)) {
    planarReflector.update(renderer, scene, camera);
    planarReflector._initialized = true;
  }

  composer.render();

  if (camLerp.active || moved || lightingParams.animateOcean) {
    requestRender();
  }
}

applyPresetImmediate(initCam);
initScene()
  .then(() => requestRender())
  .catch((err) => {
    console.error('Failed to initialize showroom:', err);
  });
