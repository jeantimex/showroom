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
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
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
}

const urlParams = new URLSearchParams(window.location.search);
const initCam = Math.max(0, Math.min(CAMERA_PRESETS.length - 1, Number(urlParams.get('cam') ?? 0) || 0));
applyPresetImmediate(initCam);

// Cancel transition when user interacts manually
controls.addEventListener('start', () => {
  camLerp.active = false;
});

// Post-processing (HDR EffectComposer + subtle cinematic Bloom + ACES OutputPass)
const renderTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
  type: THREE.HalfFloatType,
  samples: 4,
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

  // 1. Ceiling wall-washer lights (tucked close to the walls — washes the concrete walls, NOT the whole room!)
  if (lightRefs.downlightMat) {
    lightRefs.downlightMat.color.setRGB(2.6 * c, 1.75 * c, 0.98 * c);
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
        resolution: 512,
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

  // Identical warm wall-washer PointLight at EVERY ONE of the 15 ceiling wall-washer fixtures
  // (3 evenly spaced lights per bay x 5 bays) so every single light has identical color & intensity
  const wallTopZ = -(8.0 + Math.tan(THREE.MathUtils.degToRad(9)) * 4.55) + 0.42;
  const winW = 4.6, pilW = 0.7, nb = 5;
  const bayX0 = -(nb * winW + (nb - 1) * pilW) / 2;
  for (let k = 0; k < nb; k++) {
    const u0 = bayX0 + k * (winW + pilW);
    for (let j = 0; j < 3; j++) {
      const wx = u0 + winW * (j + 0.5) / 3.0;
      const wl = new THREE.PointLight(0xffbe76, 1.8, 2.8, 2.2);
      wl.position.set(wx, 4.55, wallTopZ);
      wl.userData.baseIntensity = 1.8;
      scene.add(wl);
      lightRefs.wallWasherLights.push(wl);
    }
  }

  // Real-time warm stairwell & alcove lights (Blender Y=-12.1 -> Three.js Z=+12.1)
  const stairLightConfigs = [
    { pos: [7.8, 3.3, 12.1], color: 0xffd08c, intensity: 16, distance: 12 },
    { pos: [10.6, 4.1, 12.1], color: 0xffc97a, intensity: 18, distance: 12 },
    { pos: [8.5, 2.35, 9.6], color: 0xeaf6ff, intensity: 10, distance: 10 },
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
    ? 12.6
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

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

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

  if (planarReflector) {
    planarReflector.update(renderer, scene, camera);
  }

  composer.render();
}

initScene().catch((err) => {
  console.error('Failed to initialize showroom:', err);
});
animate();
