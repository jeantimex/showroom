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
import {
  createConcreteTextures,
  createFloorTextures,
  createBrushedSteelTextures,
  createParkingLinesTexture,
} from './textures.js';
import { attachPlanarReflection } from './ReflectiveFloor.js';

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
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;
container.appendChild(renderer.domElement);

// Scene & Camera
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050608);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 120);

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
controls.maxPolarAngle = Math.PI * 0.49; // stay cleanly above the floor
controls.minPolarAngle = 0.14;
controls.minDistance = 1.5;
controls.maxDistance = 14.0;

// Camera presets (default orbits smoothly around the center of the garage)
const CAMERA_PRESETS = [
  {
    name: 'Center',
    pos: new THREE.Vector3(0.0, 1.75, 5.4),
    target: new THREE.Vector3(0.0, 1.25, 0.0),
    fov: 50,
  },
  {
    name: 'Window Wall',
    pos: new THREE.Vector3(1.2, 1.05, 4.2),
    target: new THREE.Vector3(0.0, 2.05, -7.8),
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
    pos: new THREE.Vector3(-6.2, 3.65, 3.4),
    target: new THREE.Vector3(3.5, 1.05, -6.2),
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
  requestRender();
}

const urlParams = new URLSearchParams(window.location.search);
const initCam = Math.max(0, Math.min(CAMERA_PRESETS.length - 1, Number(urlParams.get('cam') ?? 0) || 0));

// Cancel transition when user interacts manually & wake render loop on interaction
controls.addEventListener('start', () => {
  camLerp.active = false;
  requestRender();
});
controls.addEventListener('change', () => {
  if (!isRendering) requestRender();
});

// Post-processing (HDR EffectComposer + subtle cinematic Bloom + ACES OutputPass)
const renderTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
  type: THREE.HalfFloatType,
  samples: 2,
});
const composer = new EffectComposer(renderer, renderTarget);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.26, // strength
  0.55, // radius
  1.15  // threshold — only bright HDR emitters & intense reflections bloom
);
composer.addPass(bloomPass);

const outputPass = new OutputPass();
composer.addPass(outputPass);

// Group reserved for future car models (with precomputed parking bay transforms)
const carsGroup = new THREE.Group();
carsGroup.name = 'Cars';
scene.add(carsGroup);

// 5 window-aligned parking bays along the slanted window wall (Z ~ -4.8)
const CAR_BAYS = [-10.6, -5.3, 0.0, 5.3, 10.6].map((x, idx) => ({
  index: idx,
  position: new THREE.Vector3(x, 0, -4.6),
  rotationY: Math.PI * 0.14,
}));

// Expose clean API for adding car models later
window.showroom = {
  scene,
  camera,
  controls,
  carsGroup,
  CAR_BAYS,
  transitionToPreset,
  requestRender: () => requestRender(),
};

// Procedural architectural PBR textures (smooth monolithic cast concrete, no grid seams or tie holes)
const concreteTex = createConcreteTextures({
  size: 1024,
  baseRGB: [148, 124, 98],
  panelSeams: false,
  tieHoles: false,
  seed: 11,
  roughBase: 0.84,
  normalStrength: 1.0,
});

const ceilingTex = createConcreteTextures({
  size: 1024,
  baseRGB: [158, 140, 118],
  panelSeams: false,
  tieHoles: false,
  seed: 29,
  roughBase: 0.88,
  normalStrength: 0.85,
});

const floorTex = createFloorTextures({ size: 1024, seed: 42 });
const steelTex = createBrushedSteelTextures({ size: 512, seed: 88 });
const parkingTex = createParkingLinesTexture();

// Asset loading
const gltfLoader = new GLTFLoader();
const rgbeLoader = new RGBELoader();
const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();

let planarReflector = null;

// Material & dynamic light references for lil-gui Lighting controls
const lightRefs = {
  concreteMat: null,
  ceilingMat: null,
  floorMat: null,
  steelMat: null,
  rampRoadMat: null,
  trofferMat: null,
  downlightMat: null,
  nicheLightMat: null,
  uplightMat: null,
  doorGlassMat: null,
  stairLights: [],
  wallWasherLights: [],
};

const lightingParams = {
  ceilingStrength: 1.0,
  rampStrength: 1.0,
  stairStrength: 1.0,
};

function applyLightingParams() {
  const c = lightingParams.ceilingStrength;
  const r = lightingParams.rampStrength;
  const s = lightingParams.stairStrength;

  // 1. Ceiling wall-washer lights + upper fascia semicircular niche lights
  if (lightRefs.downlightMat) {
    lightRefs.downlightMat.color.setRGB(2.6 * c, 1.75 * c, 0.98 * c);
  }
  if (lightRefs.nicheLightMat) {
    lightRefs.nicheLightMat.color.setRGB(2.6 * c, 2.45 * c, 2.15 * c);
  }
  for (const wl of lightRefs.wallWasherLights) {
    wl.intensity = wl.userData.baseIntensity * c;
  }

  // 2. Ramp entrance corner uplights (28 cool uplights + curved tunnel wall cones)
  if (lightRefs.uplightMat) {
    lightRefs.uplightMat.color.setRGB(1.8 * r, 2.2 * r, 2.5 * r);
  }
  if (lightRefs.steelMat) {
    lightRefs.steelMat.lightMapIntensity = 2.85 * r;
  }
  if (lightRefs.rampRoadMat) {
    lightRefs.rampRoadMat.lightMapIntensity = 1.8 * (0.25 + 0.75 * r);
  }

  // 3. Staircase & alcove lights (warm stairwell lights + glass-door/stairwell glow)
  if (lightRefs.doorGlassMat) {
    lightRefs.doorGlassMat.color.setRGB(1.55 * (0.4 + 0.6 * s), 1.24 * (0.4 + 0.6 * s), 0.84 * (0.4 + 0.6 * s));
  }
  for (const pl of lightRefs.stairLights) {
    pl.intensity = pl.userData.baseIntensity * s;
  }

  requestRender();
}

// Setup lil-gui with Lighting folder
const gui = new GUI({ title: 'Showroom Controls', width: 250 });
const lightingFolder = gui.addFolder('Lighting');
lightingFolder.add(lightingParams, 'ceilingStrength', 0, 2.5, 0.05).name('Ceiling Lights').onChange(applyLightingParams);
lightingFolder.add(lightingParams, 'rampStrength', 0, 2.5, 0.05).name('Ramp Uplights').onChange(applyLightingParams);
lightingFolder.add(lightingParams, 'stairStrength', 0, 2.5, 0.05).name('Staircase Lights').onChange(applyLightingParams);
lightingFolder.open();

if (urlParams.get('hud') === '0') {
  gui.hide();
}

function setProgress(pct) {
  if (loaderFill) loaderFill.style.width = `${Math.min(100, Math.round(pct))}%`;
}

async function initScene() {
  setProgress(15);

  const [gltf, envTex, lmShell, lmFloor] = await Promise.all([
    gltfLoader.loadAsync('/assets/garage.glb').then((res) => { setProgress(40); return res; }),
    rgbeLoader.loadAsync('/assets/env_garage.hdr').then((res) => { setProgress(62); return res; }),
    rgbeLoader.loadAsync('/assets/lm_shell.hdr').then((res) => { setProgress(82); return res; }),
    rgbeLoader.loadAsync('/assets/lm_floor.hdr').then((res) => { setProgress(95); return res; }),
  ]);

  // Configure 360 HDR PMREM environment for metallic/glossy surfaces and future cars
  envTex.mapping = THREE.EquirectangularReflectionMapping;
  const envRT = pmrem.fromEquirectangular(envTex);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.65;
  envTex.dispose();

  // Configure Cycles baked HDR irradiance lightmaps (use uv1 = TEXCOORD_1, flipY = false for glTF)
  for (const lm of [lmShell, lmFloor]) {
    lm.flipY = false;
    lm.channel = 1;
    lm.minFilter = THREE.LinearFilter;
    lm.magFilter = THREE.LinearFilter;
    lm.generateMipmaps = false;
    lm.needsUpdate = true;
  }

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
        normalMap: floorTex.normalMap,
        normalScale: new THREE.Vector2(0.16, 0.16),
        roughness: 1.0,
        metalness: 0.06,
        clearcoat: 0.40,
        clearcoatRoughness: 0.18,
        envMapIntensity: 0.25,
        lightMap: hasUV1 ? lmFloor : null,
        lightMapIntensity: 2.0,
      });

      obj.material = floorMat;
      lightRefs.floorMat = floorMat;
      planarReflector = attachPlanarReflection(obj, floorMat, {
        resolution: 384,
        strength: 0.62,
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
      return;
    }

    if (matName === 'concrete') {
      obj.material = new THREE.MeshStandardMaterial({
        name: 'concrete_pbr',
        color: new THREE.Color(0xffffff),
        map: concreteTex.map,
        roughnessMap: concreteTex.roughnessMap,
        normalMap: concreteTex.normalMap,
        normalScale: new THREE.Vector2(0.38, 0.38),
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.04,
        lightMap: hasUV1 ? lmShell : null,
        lightMapIntensity: 2.15,
      });
      lightRefs.concreteMat = obj.material;
      return;
    }

    if (matName === 'ceiling') {
      obj.material = new THREE.MeshStandardMaterial({
        name: 'ceiling_pbr',
        color: new THREE.Color(0xffffff),
        map: ceilingTex.map,
        roughnessMap: ceilingTex.roughnessMap,
        normalMap: ceilingTex.normalMap,
        normalScale: new THREE.Vector2(0.3, 0.3),
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.04,
        lightMap: hasUV1 ? lmShell : null,
        lightMapIntensity: 2.0,
      });
      lightRefs.ceilingMat = obj.material;
      return;
    }

    if (matName === 'ramp_road') {
      obj.material = new THREE.MeshStandardMaterial({
        name: 'ramp_road_pbr',
        color: new THREE.Color(0xb8bec6),
        map: floorTex.map,
        roughnessMap: floorTex.roughnessMap,
        normalMap: floorTex.normalMap,
        normalScale: new THREE.Vector2(0.15, 0.15),
        roughness: 0.92,
        metalness: 0.05,
        envMapIntensity: 0.14,
        lightMap: hasUV1 ? lmShell : null,
        lightMapIntensity: 1.8,
      });
      lightRefs.rampRoadMat = obj.material;
      return;
    }

    if (matName === 'steel') {
      obj.material = new THREE.MeshStandardMaterial({
        name: 'steel_pbr',
        color: new THREE.Color(0xcfd8e2),
        map: steelTex.map,
        roughnessMap: steelTex.roughnessMap,
        normalMap: steelTex.normalMap,
        normalScale: new THREE.Vector2(0.14, 0.14),
        roughness: 0.78,
        metalness: 0.28,
        envMapIntensity: 0.18,
        lightMap: hasUV1 ? lmShell : null,
        lightMapIntensity: 2.85,
      });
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
      });
      return;
    }

    if (matName === 'frame') {
      obj.material = new THREE.MeshStandardMaterial({
        name: 'frame_pbr',
        color: new THREE.Color(0x111317),
        roughness: 0.34,
        metalness: 0.78,
        envMapIntensity: 0.7,
      });
      return;
    }

    if (matName === 'aluminum') {
      obj.material = new THREE.MeshStandardMaterial({
        name: 'aluminum_pbr',
        color: new THREE.Color(0xc4cbd4),
        roughness: 0.32,
        metalness: 0.82,
        envMapIntensity: 0.85,
      });
      return;
    }

    if (matName === 'stair_glass') {
      obj.material = new THREE.MeshPhysicalMaterial({
        name: 'stair_glass_pbr',
        color: new THREE.Color(0xdff2ff),
        transparent: true,
        opacity: 0.14,
        roughness: 0.08,
        metalness: 0.1,
        reflectivity: 0.9,
        envMapIntensity: 1.2,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      return;
    }

    // Emitters (HDR values above bloom threshold 1.15 for realistic film halation)
    if (matName === 'daylight') {
      obj.material = new THREE.MeshBasicMaterial({
        name: 'daylight_emit',
        color: new THREE.Color(2.45, 2.65, 2.85),
        toneMapped: true,
      });
      return;
    }

    if (matName === 'shade') {
      obj.material = new THREE.MeshBasicMaterial({
        name: 'shade_emit',
        color: new THREE.Color(1.48, 1.34, 1.10),
        toneMapped: true,
      });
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

    if (matName === 'downlight') {
      obj.material = new THREE.MeshBasicMaterial({
        name: 'downlight_emit',
        color: new THREE.Color(2.6, 1.75, 0.98),
        toneMapped: true,
      });
      lightRefs.downlightMat = obj.material;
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
      });
      lightRefs.uplightMat = obj.material;
      return;
    }

    if (matName === 'doorglass') {
      obj.material = new THREE.MeshBasicMaterial({
        name: 'doorglass_emit',
        color: new THREE.Color(1.55, 1.24, 0.84),
        toneMapped: true,
      });
      lightRefs.doorGlassMat = obj.material;
      return;
    }

    if (matName === 'floor_led') {
      obj.material = new THREE.MeshBasicMaterial({
        name: 'floor_led_emit',
        color: new THREE.Color(0.35, 2.1, 3.2),
        toneMapped: true,
      });
    }
  });

  scene.add(gltf.scene);

  // 5 bay-centered warm wall-washer PointLights (1 per window bay instead of 15 to cut per-pixel GPU shader cost)
  const wallTopZ = -(8.0 + Math.tan(THREE.MathUtils.degToRad(9)) * 4.55) + 0.42;
  const winW = 4.6, pilW = 0.7, nb = 5;
  const bayX0 = -(nb * winW + (nb - 1) * pilW) / 2;
  for (let k = 0; k < nb; k++) {
    const wx = bayX0 + k * (winW + pilW) + winW * 0.5;
    const wl = new THREE.PointLight(0xffbe76, 3.2, 5.2, 2.0);
    wl.position.set(wx, 4.5, wallTopZ);
    wl.userData.baseIntensity = 3.2;
    scene.add(wl);
    lightRefs.wallWasherLights.push(wl);
  }

  // Real-time warm stairwell, alcove & kitchenette lights (Blender Y -> Three.js -Z)
  const stairLightConfigs = [
    { pos: [7.1, 3.7, 14.8], color: 0xffce88, intensity: 24, distance: 12 },
    { pos: [6.6, 2.35, 11.4], color: 0xeaf6ff, intensity: 12, distance: 11 },
    { pos: [11.4, 2.35, 12.2], color: 0xffd49e, intensity: 14, distance: 12 },
  ];
  for (const cfg of stairLightConfigs) {
    const pl = new THREE.PointLight(cfg.color, cfg.intensity, cfg.distance, 1.8);
    pl.position.set(...cfg.pos);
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
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.resolution.set(w, h);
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
  controls.target.y = THREE.MathUtils.clamp(controls.target.y, 0.35, 3.6);
  controls.target.z = THREE.MathUtils.clamp(controls.target.z, -6.0, 6.0);

  _rayDir.subVectors(camera.position, controls.target);
  const dist = _rayDir.length();
  if (dist < 1e-4) return;
  _rayDir.divideScalar(dist);

  // Inner room bounds (parallel \ \ walls: window wall leans outward to -Z, right wall has lower alcove)
  const maxZNeg = 7.35;
  const maxZPos = camera.position.y < 2.4
    ? (camera.position.x > 4.2 ? 12.4 : 13.8)
    : 7.3 - Math.tan(THREE.MathUtils.degToRad(9)) * Math.max(camera.position.y, controls.target.y);
  const minB = [-15.2, 0.35, -maxZNeg];
  const maxB = [15.2, 4.4, maxZPos];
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
let lastRenderTime = 0;
const MIN_FRAME_MS = 1000 / 60;

function requestRender() {
  if (document.hidden || rafId !== null) return;
  rafId = requestAnimationFrame(renderFrame);
}

function renderFrame(now) {
  rafId = null;
  if (document.hidden) return;

  if (now - lastRenderTime < MIN_FRAME_MS - 1) {
    rafId = requestAnimationFrame(renderFrame);
    return;
  }
  lastRenderTime = now;

  isRendering = true;
  const dt = Math.min(clock.getDelta(), 0.05);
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

  if (planarReflector) {
    planarReflector.update(renderer, scene, camera);
  }

  composer.render();

  // Keep animating only while preset transition or OrbitControls damping is still settling
  const moved =
    camera.position.distanceToSquared(_prevCamPos) > 1e-7 ||
    controls.target.distanceToSquared(_prevTarget) > 1e-7;
  if (camLerp.active || moved) {
    requestRender();
  }
}

applyPresetImmediate(initCam);
initScene()
  .then(() => requestRender())
  .catch((err) => {
    console.error('Failed to initialize showroom:', err);
  });
