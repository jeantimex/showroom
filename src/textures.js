import * as THREE from 'three';

// Fast deterministic hash for tileable 2D value noise
function hash2(ix, iy, seed) {
  let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileableNoise(u, v, freq, seed) {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const x0 = ((ix % freq) + freq) % freq;
  const y0 = ((iy % freq) + freq) % freq;
  const x1 = (x0 + 1) % freq;
  const y1 = (y0 + 1) % freq;

  const n00 = hash2(x0, y0, seed);
  const n10 = hash2(x1, y0, seed);
  const n01 = hash2(x0, y1, seed);
  const n11 = hash2(x1, y1, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function fbmTileable(u, v, baseFreq, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let freq = baseFreq;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileableNoise(u, v, freq, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function makeCanvasTexture(canvas, colorSpace = THREE.SRGBColorSpace, repeat = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  } else {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

function buildNormalCanvas(heightField, size, strength) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const hAt = (x, y) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heightField[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = hAt(x - 1, y - 1);
      const t  = hAt(x,     y - 1);
      const tr = hAt(x + 1, y - 1);
      const l  = hAt(x - 1, y);
      const r  = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const b  = hAt(x,     y + 1);
      const br = hAt(x + 1, y + 1);

      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dx * strength;
      let ny = -dy * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      d[idx]     = Math.round((nx * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Cast-in-place architectural concrete panels (1 UV tile = 4m x 4m, divided into 2x2 panels).
 * Matches the warm brownish-gray cast concrete walls & ceiling in Tony Stark's garage.
 */
export function createConcreteTextures({
  size = 1024,
  baseRGB = [166, 146, 122],
  panelsPerTile = 2,
  panelSeams = false,
  tieHoles = false,
  seed = 11,
  roughBase = 0.80,
  normalStrength = 2.6,
} = {}) {
  const cAlbedo = document.createElement('canvas');
  const cRough = document.createElement('canvas');
  cAlbedo.width = cRough.width = size;
  cAlbedo.height = cRough.height = size;
  const ctxA = cAlbedo.getContext('2d');
  const ctxR = cRough.getContext('2d');
  const imgA = ctxA.createImageData(size, size);
  const imgR = ctxR.createImageData(size, size);
  const heightField = new Float32Array(size * size);

  const dA = imgA.data;
  const dR = imgR.data;

  // Precompute tie-hole positions in normalized [0..1] UV space
  const holes = [];
  if (tieHoles) {
    const step = 1 / panelsPerTile;
    for (let py = 0; py < panelsPerTile; py++) {
      for (let px = 0; px < panelsPerTile; px++) {
        for (const ox of [0.16, 0.84]) {
          for (const oy of [0.18, 0.82]) {
            holes.push([(px + ox) * step, (py + oy) * step]);
          }
        }
      }
    }
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Multi-scale concrete mottling + subtle vertical formwork streaks
      const macro = fbmTileable(u, v, 4, 4, seed);
      const streak = tileableNoise(u, v * 0.25, 16, seed + 77);
      const fine = fbmTileable(u, v, 32, 3, seed + 141);
      const micro = hash2(x, y, seed + 211);

      // Architectural precast concrete slab seams + subtle edge darkening (AO) + per-slab tonal variation
      let panelVar = 0;
      let seamMask = 0;
      let edgeAO = 0;
      if (panelSeams) {
        const px = Math.floor(u * panelsPerTile);
        const py = Math.floor(v * panelsPerTile);
        panelVar = (hash2(px, py, seed + 503) - 0.5) * 0.13;
        const pu = (u * panelsPerTile) % 1;
        const pv = (v * panelsPerTile) % 1;
        const seamDist = Math.min(Math.min(pu, 1 - pu), Math.min(pv, 1 - pv));
        if (seamDist < 0.0026) {
          seamMask = 1.0 - seamDist / 0.0026;
        }
        if (seamDist < 0.012) {
          const tEdge = 1.0 - seamDist / 0.012;
          edgeAO = tEdge * tEdge * 0.07;
        }
      }

      // Tie-rod dimples
      let holeMask = 0;
      if (tieHoles) {
        for (let i = 0; i < holes.length; i++) {
          const dx = u - holes[i][0];
          const dy = v - holes[i][1];
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < 0.009) {
            holeMask = Math.max(holeMask, 1.0 - dist / 0.009);
          }
        }
      }

      const shade = 0.80 + macro * 0.30 + (streak - 0.5) * 0.08 + (fine - 0.5) * 0.09 + (micro - 0.5) * 0.03 + panelVar;
      const seamDark = 1.0 - seamMask * 0.34 - edgeAO - holeMask * 0.48;

      const idx = (y * size + x) * 4;
      dA[idx]     = Math.max(0, Math.min(255, Math.round(baseRGB[0] * shade * seamDark)));
      dA[idx + 1] = Math.max(0, Math.min(255, Math.round(baseRGB[1] * shade * seamDark)));
      dA[idx + 2] = Math.max(0, Math.min(255, Math.round(baseRGB[2] * shade * seamDark)));
      dA[idx + 3] = 255;

      const rough = Math.max(0.45, Math.min(0.98, roughBase + (0.5 - macro) * 0.16 + (fine - 0.5) * 0.08 + seamMask * 0.12));
      const rByte = Math.round(rough * 255);
      dR[idx] = dR[idx + 1] = dR[idx + 2] = rByte;
      dR[idx + 3] = 255;

      heightField[y * size + x] =
        macro * 0.35 + fine * 0.35 + micro * 0.12 - seamMask * 0.45 - holeMask * 0.75;
    }
  }

  ctxA.putImageData(imgA, 0, 0);
  ctxR.putImageData(imgR, 0, 0);
  const cNorm = buildNormalCanvas(heightField, size, normalStrength);

  return {
    map: makeCanvasTexture(cAlbedo, THREE.SRGBColorSpace, true),
    roughnessMap: makeCanvasTexture(cRough, THREE.NoColorSpace, true),
    normalMap: makeCanvasTexture(cNorm, THREE.NoColorSpace, true),
  };
}

/**
 * Weathered industrial troweled gray concrete workshop floor (matching Iron Man 1 — matte/satin, aged patina).
 */
export function createFloorTextures({ size = 1024, seed = 42 } = {}) {
  const cAlbedo = document.createElement('canvas');
  const cRough = document.createElement('canvas');
  cAlbedo.width = cRough.width = size;
  cAlbedo.height = cRough.height = size;
  const ctxA = cAlbedo.getContext('2d');
  const ctxR = cRough.getContext('2d');
  const imgA = ctxA.createImageData(size, size);
  const imgR = ctxR.createImageData(size, size);
  const heightField = new Float32Array(size * size);

  const dA = imgA.data;
  const dR = imgR.data;
  const slabs = 2; // 2m x 2m subtle floor expansion grid

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Multi-scale aged concrete mottling, worn trowel clouds, darker scuff/oil patches, and fine aggregate
      const macro = fbmTileable(u, v, 2, 4, seed);
      const swirl = fbmTileable(u, v, 5, 4, seed + 17);
      const scuff = fbmTileable(u * 1.0, v * 0.5, 6, 3, seed + 89);
      const aggregate = fbmTileable(u, v, 28, 3, seed + 61);
      const micro = hash2(x, y, seed + 131);

      // Subtle dark worn scuff patches (aged workshop concrete patina)
      const stain = scuff < 0.36 ? (0.36 - scuff) * 0.65 : 0.0;

      // Very subtle architectural saw-cut expansion joints
      const pu = (u * slabs) % 1;
      const pv = (v * slabs) % 1;
      const seamDist = Math.min(Math.min(pu, 1 - pu), Math.min(pv, 1 - pv));
      let seamMask = 0;
      if (seamDist < 0.0028) {
        const t = seamDist / 0.0028;
        seamMask = (1.0 - t) * (1.0 - t);
      }

      // Cool-neutral weathered industrial gray concrete (matching Iron Man 1 still)
      const tone =
        0.74 +
        macro * 0.28 +
        (swirl - 0.5) * 0.20 +
        (aggregate - 0.5) * 0.14 +
        (micro - 0.5) * 0.05 -
        stain;
      const seamDark = 1.0 - seamMask * 0.38;

      const idx = (y * size + x) * 4;
      dA[idx]     = Math.max(0, Math.min(255, Math.round(74 * tone * seamDark)));
      dA[idx + 1] = Math.max(0, Math.min(255, Math.round(77 * tone * seamDark)));
      dA[idx + 2] = Math.max(0, Math.min(255, Math.round(75 * tone * seamDark)));
      dA[idx + 3] = 255;

      // Satin-matte weathered concrete roughness (0.44..0.82 — soft diffused sheen, NOT mirror-glossy!)
      const rough = Math.max(
        0.42,
        Math.min(0.92, 0.58 + (0.5 - macro) * 0.22 + (swirl - 0.5) * 0.16 + (aggregate - 0.5) * 0.10 + stain * 0.25 + seamMask * 0.32)
      );
      const rByte = Math.round(rough * 255);
      dR[idx] = dR[idx + 1] = dR[idx + 2] = rByte;
      dR[idx + 3] = 255;

      heightField[y * size + x] = macro * 0.14 + swirl * 0.12 + aggregate * 0.12 + micro * 0.05 - seamMask * 0.25;
    }
  }

  ctxA.putImageData(imgA, 0, 0);
  ctxR.putImageData(imgR, 0, 0);
  const cNorm = buildNormalCanvas(heightField, size, 1.35);

  return {
    map: makeCanvasTexture(cAlbedo, THREE.SRGBColorSpace, true),
    roughnessMap: makeCanvasTexture(cRough, THREE.NoColorSpace, true),
    normalMap: makeCanvasTexture(cNorm, THREE.NoColorSpace, true),
  };
}

/**
 * Brushed architectural stainless steel panel for the -X feature wall (with vertical panel seams).
 */
export function createBrushedSteelTextures({ size = 512, seed = 88 } = {}) {
  const cAlbedo = document.createElement('canvas');
  const cRough = document.createElement('canvas');
  cAlbedo.width = cRough.width = size;
  cAlbedo.height = cRough.height = size;
  const ctxA = cAlbedo.getContext('2d');
  const ctxR = cRough.getContext('2d');
  const imgA = ctxA.createImageData(size, size);
  const imgR = ctxR.createImageData(size, size);
  const heightField = new Float32Array(size * size);

  const dA = imgA.data;
  const dR = imgR.data;
  const panels = 4; // vertical brushed steel sheets every 1m

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Fine sleek vertical brushed metal grain
      const brush = tileableNoise(u, v * 0.05, 192, seed);
      const fine = hash2(x, y >> 2, seed + 37);
      const broad = fbmTileable(u, v, 3, 3, seed + 19);

      const pu = (u * panels) % 1;
      const seamDist = Math.min(pu, 1 - pu);
      const seamMask = seamDist < 0.008 ? 1.0 - seamDist / 0.008 : 0;

      const shade = 0.94 + (brush - 0.5) * 0.05 + (fine - 0.5) * 0.03 + (broad - 0.5) * 0.06;
      const seamDark = 1.0 - seamMask * 0.42;

      const idx = (y * size + x) * 4;
      dA[idx]     = Math.max(0, Math.min(255, Math.round(162 * shade * seamDark)));
      dA[idx + 1] = Math.max(0, Math.min(255, Math.round(170 * shade * seamDark)));
      dA[idx + 2] = Math.max(0, Math.min(255, Math.round(180 * shade * seamDark)));
      dA[idx + 3] = 255;

      const rough = Math.max(0.24, Math.min(0.65, 0.36 + (brush - 0.5) * 0.06 + seamMask * 0.25));
      const rByte = Math.round(rough * 255);
      dR[idx] = dR[idx + 1] = dR[idx + 2] = rByte;
      dR[idx + 3] = 255;

      heightField[y * size + x] = brush * 0.04 - seamMask * 0.35;
    }
  }

  ctxA.putImageData(imgA, 0, 0);
  ctxR.putImageData(imgR, 0, 0);
  const cNorm = buildNormalCanvas(heightField, size, 0.9);

  return {
    map: makeCanvasTexture(cAlbedo, THREE.SRGBColorSpace, true),
    roughnessMap: makeCanvasTexture(cRough, THREE.NoColorSpace, true),
    normalMap: makeCanvasTexture(cNorm, THREE.NoColorSpace, true),
  };
}

/**
 * Painted 45-degree angled yellow parking bay stripes along the window wall (10 bays: 2 per double-pane window).
 * Mapped to Floor's 0..1 LM UV (X in [-16..16], Y_blender in [-7.0..+7.0], window wall at +Y -> v_gltf=0 -> canvas y=0).
 */
export function createParkingLinesTexture() {
  const w = 2048;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const halfL = 16.0;
  const halfW = 7.0;
  const toCanvas = (xW, yW) => [
    ((xW + halfL) / (2 * halfL)) * w,
    ((halfW - yW) / (2 * halfW)) * h,
  ];

  // 6 spacious 45-degree supercar parking bays (1.5x wider: pitch = 3.95m along wall -> ~2.80m perpendicular width)
  // First stripe starts well clear of the -X ramp garage entrance (-16m -> tip at -13.15m)
  const nCars = 6;
  const pitch = 3.95;
  const xStart = -10.4;

  ctx.strokeStyle = 'rgba(218, 174, 58, 0.52)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';

  const yWall = halfW - 0.45; // 6.55m (0.45m off the slanted window wall)
  const diag = 2.75;          // 45-deg diagonal projection (stripe length ~3.89m, slanting toward -X ramp entrance)

  for (let k = 0; k <= nCars; k++) {
    const x0 = xStart + k * pitch;
    const y0 = yWall;
    const x1 = x0 - diag;
    const y1 = y0 - diag;

    const [cx0, cy0] = toCanvas(x0, y0);
    const [cx1, cy1] = toCanvas(x1, y1);
    ctx.beginPath();
    ctx.moveTo(cx0, cy0);
    ctx.lineTo(cx1, cy1);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}
