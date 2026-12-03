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

      // Multi-scale concrete mottling + subtle vertical formwork & weathering streaks + rare air-void bugholes
      const macro = fbmTileable(u, v, 4, 4, seed);
      const patina = fbmTileable(u, v, 7, 3, seed + 43);
      const streak = tileableNoise(u, v * 0.22, 18, seed + 77);
      const fine = fbmTileable(u, v, 32, 3, seed + 141);
      const micro = hash2(x, y, seed + 211);
      const bughole = hash2(x, y, seed + 919) > 0.9972 ? 0.28 : 0.0;

      // Architectural precast concrete slab seams + subtle edge darkening (AO) + per-slab tonal variation + faint seam drip
      let panelVar = 0;
      let seamMask = 0;
      let edgeAO = 0;
      let seamDrip = 0;
      if (panelSeams) {
        const px = Math.floor(u * panelsPerTile);
        const py = Math.floor(v * panelsPerTile);
        panelVar = (hash2(px, py, seed + 503) - 0.5) * 0.15;
        const pu = (u * panelsPerTile) % 1;
        const pv = (v * panelsPerTile) % 1;
        const seamDist = Math.min(Math.min(pu, 1 - pu), Math.min(pv, 1 - pv));
        if (seamDist < 0.0026) {
          seamMask = 1.0 - seamDist / 0.0026;
        }
        if (seamDist < 0.015) {
          const tEdge = 1.0 - seamDist / 0.015;
          edgeAO = tEdge * tEdge * 0.085;
        }
        // Subtle rainwater/dust weathering trailing down from horizontal slab joints
        if (pv < 0.14) {
          seamDrip = (1.0 - pv / 0.14) * (1.0 - pv / 0.14) * Math.max(0, streak - 0.42) * 0.14;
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

      const shade =
        0.79 +
        macro * 0.30 +
        (patina - 0.5) * 0.10 +
        (streak - 0.5) * 0.095 +
        (fine - 0.5) * 0.10 +
        (micro - 0.5) * 0.035 +
        panelVar -
        seamDrip;
      const seamDark = 1.0 - seamMask * 0.36 - edgeAO - holeMask * 0.48 - bughole;

      const idx = (y * size + x) * 4;
      dA[idx]     = Math.max(0, Math.min(255, Math.round(baseRGB[0] * shade * seamDark)));
      dA[idx + 1] = Math.max(0, Math.min(255, Math.round(baseRGB[1] * shade * seamDark)));
      dA[idx + 2] = Math.max(0, Math.min(255, Math.round(baseRGB[2] * shade * seamDark)));
      dA[idx + 3] = 255;

      const rough = Math.max(
        0.44,
        Math.min(0.98, roughBase + (0.5 - macro) * 0.18 + (patina - 0.5) * 0.10 + (fine - 0.5) * 0.08 + seamMask * 0.12 + seamDrip * 0.35)
      );
      const rByte = Math.round(rough * 255);
      dR[idx] = dR[idx + 1] = dR[idx + 2] = rByte;
      dR[idx + 3] = 255;

      heightField[y * size + x] =
        macro * 0.35 + fine * 0.35 + micro * 0.12 - seamMask * 0.45 - holeMask * 0.75 - bughole * 0.85;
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

      // Subtle dark worn scuff & oil-patina patches + faint tire-polished wear + rare hairline shrinkage crack
      const stain = scuff < 0.38 ? (0.38 - scuff) * 0.72 : 0.0;
      const crackField = Math.abs(fbmTileable(u, v, 5, 3, seed + 317) - 0.5);
      const crack = crackField < 0.0032 ? (1.0 - crackField / 0.0032) * 0.24 : 0.0;

      // Subtle slab-to-slab tonal variation + architectural saw-cut expansion joints + edge dust
      const sx = Math.floor(u * slabs);
      const sy = Math.floor(v * slabs);
      const slabVar = (hash2(sx, sy, seed + 613) - 0.5) * 0.08;
      const pu = (u * slabs) % 1;
      const pv = (v * slabs) % 1;
      const seamDist = Math.min(Math.min(pu, 1 - pu), Math.min(pv, 1 - pv));
      let seamMask = 0;
      let seamDust = 0;
      if (seamDist < 0.0028) {
        const t = seamDist / 0.0028;
        seamMask = (1.0 - t) * (1.0 - t);
      }
      if (seamDist < 0.018) {
        const tD = 1.0 - seamDist / 0.018;
        seamDust = tD * tD * 0.045;
      }

      // Cool-neutral weathered industrial gray concrete (realistic lived-in Malibu workshop patina)
      const tone =
        0.73 +
        macro * 0.29 +
        (swirl - 0.5) * 0.22 +
        (aggregate - 0.5) * 0.15 +
        (micro - 0.5) * 0.055 +
        slabVar -
        stain -
        crack -
        seamDust;
      const seamDark = 1.0 - seamMask * 0.40;

      const idx = (y * size + x) * 4;
      dA[idx]     = Math.max(0, Math.min(255, Math.round(74 * tone * seamDark)));
      dA[idx + 1] = Math.max(0, Math.min(255, Math.round(77 * tone * seamDark)));
      dA[idx + 2] = Math.max(0, Math.min(255, Math.round(75 * tone * seamDark)));
      dA[idx + 3] = 255;

      // Satin-matte weathered concrete roughness (0.40..0.92 — realistic worn trowel sheen & dusty matte patches)
      const rough = Math.max(
        0.40,
        Math.min(0.92, 0.58 + (0.5 - macro) * 0.24 + (swirl - 0.5) * 0.18 + (aggregate - 0.5) * 0.10 + stain * 0.28 + seamMask * 0.32 + seamDust * 0.9)
      );
      const rByte = Math.round(rough * 255);
      dR[idx] = dR[idx + 1] = dR[idx + 2] = rByte;
      dR[idx + 3] = 255;

      heightField[y * size + x] = macro * 0.14 + swirl * 0.12 + aggregate * 0.12 + micro * 0.05 - seamMask * 0.25 - crack * 0.45;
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

  // Slightly muted aged traffic-yellow paint with stencil butt caps, then heavily & uniquely scuffed per stripe
  ctx.strokeStyle = 'rgba(204, 162, 62, 0.62)';
  ctx.lineWidth = 7;
  ctx.lineCap = 'butt';

  const yWall = halfW - 0.45; // 6.55m (0.45m off the slanted window wall)
  const diag = 2.75;          // 45-deg diagonal projection (stripe length ~3.89m, slanting toward -X ramp entrance)

  // Precompute each stripe's canvas endpoints and unique random tire-scuff / rubbed-off zones
  const stripes = [];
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

    // Generate 3..5 unique random rubbed-off / broken-paint wear zones at different positions along this stripe
    const nScuffs = 3 + Math.floor(hash2(k, 11, 503) * 3);
    const scuffs = [];
    for (let j = 0; j < nScuffs; j++) {
      scuffs.push({
        t: 0.06 + hash2(k * 7 + j, 23, 811) * 0.88,         // random position along stripe (0=wall, 1=front tip)
        halfLen: 0.035 + hash2(k * 7 + j, 41, 823) * 0.095, // random patch length (some narrow breaks, some wide rubs)
        strength: 0.55 + hash2(k * 7 + j, 59, 839) * 0.45,  // up to 100% rubbed through to bare concrete!
      });
    }
    const dx = cx1 - cx0;
    const dy = cy1 - cy0;
    stripes.push({ cx0, cy0, dx, dy, len2: dx * dx + dy * dy, scuffs, seed: 131 + k * 97 });
  }

  // Organic per-stripe paint abrasion pass (distinct rubbed-off breaks, tire scuffs, flaky edges & concrete bleed-through)
  const imgData = ctx.getImageData(0, 0, w, h);
  const px = imgData.data;
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const a = px[idx + 3];
      if (a === 0) continue;

      // Find which stripe this pixel belongs to and its normalized position t in [0..1] along that stripe
      let bestStripe = stripes[0];
      let bestDist2 = Infinity;
      let bestT = 0;
      for (let s = 0; s < stripes.length; s++) {
        const st = stripes[s];
        const t = Math.max(0, Math.min(1, ((x - st.cx0) * st.dx + (y - st.cy0) * st.dy) / st.len2));
        const pxS = st.cx0 + t * st.dx;
        const pyS = st.cy0 + t * st.dy;
        const d2 = (x - pxS) * (x - pxS) + (y - pyS) * (y - pyS);
        if (d2 < bestDist2) {
          bestDist2 = d2;
          bestStripe = st;
          bestT = t;
        }
      }

      const u = x / w;
      const macro = fbmTileable(u * 1.7 + bestStripe.seed * 0.013, v * 1.7, 18, 3, bestStripe.seed);
      const flake = fbmTileable(u * 2.5 + bestStripe.seed * 0.029, v * 2.5, 64, 3, bestStripe.seed + 53);
      const grit = hash2(x, y, bestStripe.seed + 199);

      // Accumulate localized tire-rub / scraped-through breaks unique to this stripe
      let scuffWear = 0;
      for (let j = 0; j < bestStripe.scuffs.length; j++) {
        const sc = bestStripe.scuffs[j];
        const dt = Math.abs(bestT - sc.t) / sc.halfLen;
        if (dt < 1.0) {
          const falloff = (1.0 - dt * dt);
          scuffWear = Math.max(scuffWear, falloff * sc.strength);
        }
      }

      // Edge flaking (paint chips off more easily along the outer 1-2px edges of each stripe)
      const edgeFrac = Math.min(1.0, Math.sqrt(bestDist2) / 3.4);
      const edgeChip = edgeFrac * edgeFrac * (0.48 - flake) * 1.35;

      // Combine localized tire-rub breaks + organic flake noise so paint breaks apart raggedly like real worn floor paint
      const paintSurvive = Math.max(
        0.0,
        Math.min(1.0, 1.05 - scuffWear * (0.75 + 0.55 * (1.0 - flake)) - Math.max(0, edgeChip) - (0.46 - macro) * 0.55)
      );
      // Crisp micro-speckle threshold so bare concrete peeks cleanly through scuffed zones instead of soft fog
      const grainMask = paintSurvive < 0.18 ? 0.0 : (paintSurvive + (grit - 0.5) * 0.22);
      const finalKeep = Math.max(0.0, Math.min(1.0, (grainMask - 0.14) / 0.62));

      // Slightly dust-fade and desaturate surviving edges toward gray concrete
      const dustMix = (1.0 - finalKeep) * 0.45 + (1.0 - macro) * 0.24;
      px[idx]     = Math.round(px[idx] * (1.0 - dustMix) + 120 * dustMix);
      px[idx + 1] = Math.round(px[idx + 1] * (1.0 - dustMix) + 118 * dustMix);
      px[idx + 2] = Math.round(px[idx + 2] * (1.0 - dustMix) + 110 * dustMix);
      px[idx + 3] = Math.round(a * finalKeep);
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Tony Stark's iconic flush center flight-test metal floor grid (8x5 modular gunmetal steel tiles
 * with brushed-aluminum grid seams, recessed bolts, and uniform metallic patina).
 */
export function createFlightTestGridTexture({ size = 1024 } = {}) {
  const width = size;
  const height = size;
  const cAlbedo = document.createElement('canvas');
  const cRough = document.createElement('canvas');
  cAlbedo.width = cRough.width = width;
  cAlbedo.height = cRough.height = height;
  const ctxA = cAlbedo.getContext('2d');
  const ctxR = cRough.getContext('2d');
  const imgA = ctxA.createImageData(width, height);
  const imgR = ctxR.createImageData(width, height);
  const heightField = new Float32Array(width * height);
  const dA = imgA.data;
  const dR = imgR.data;

  const cols = 8;
  const rows = 5;

  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const idx = (y * width + x) * 4;

      // Outer brushed-aluminum perimeter frame (aspect-corrected for 6.4m x 3.8m plane)
      const borderX = Math.min(u, 1 - u) * width;
      const borderY = Math.min(v, 1 - v) * height * (3.8 / 6.4);
      const borderDist = Math.min(borderX, borderY);
      const isOuterFrame = borderDist < 9;

      // Modular 8x5 tile coordinates (aspect-corrected uniform grid rib width in X & Y)
      const gx = u * cols;
      const gy = v * rows;
      const tx = Math.floor(gx);
      const ty = Math.floor(gy);
      const fx = gx - tx;
      const fy = gy - ty;
      const edgePxX = Math.min(fx, 1 - fx) * (width / cols);
      const edgePxY = Math.min(fy, 1 - fy) * (height / rows) * (3.8 / 6.4);
      const edgeDist = Math.min(edgePxX, edgePxY);

      const isGridBar = edgeDist < 3.4 || isOuterFrame;
      const isGroove = !isOuterFrame && edgeDist < 1.1;

      // Uniform dark gunmetal tone with very subtle brushed steel grain & micro wear
      const tileVar = (hash2(tx, ty, 311) - 0.5) * 0.04;
      const brush = tileableNoise(u * 4.0, v * 0.6, 48, 409);
      const scuff = fbmTileable(u, v, 7, 3, 521);
      const micro = hash2(x, y, 617);

      // Subtle corner hex-bolt dimples inside each steel plate
      const bx = Math.min(Math.abs(fx - 0.08), Math.abs(fx - 0.92)) * (width / cols);
      const by = Math.min(Math.abs(fy - 0.10), Math.abs(fy - 0.90)) * (height / rows) * (3.8 / 6.4);
      const boltDist = Math.sqrt(bx * bx + by * by);
      const isBolt = !isOuterFrame && boltDist < 2.1;

      let r, g, b, rough, hVal;
      if (isGroove) {
        r = 22; g = 24; b = 27;
        rough = 0.85;
        hVal = -0.5;
      } else if (isGridBar) {
        // Uniform brushed-aluminum / stainless steel grid ribs (catches overhead troffer reflections!)
        const rib = 0.92 + (brush - 0.5) * 0.08 + (micro - 0.5) * 0.04;
        r = Math.round(176 * rib);
        g = Math.round(184 * rib);
        b = Math.round(192 * rib);
        rough = 0.30 + (0.5 - brush) * 0.06;
        hVal = 0.30;
      } else {
        // Consistent dark gunmetal steel test plates with very subtle workshop patina
        const shade = 0.90 + tileVar + (brush - 0.5) * 0.07 + (scuff - 0.5) * 0.08 + (micro - 0.5) * 0.03;
        const boltDark = isBolt ? 0.60 : 1.0;
        r = Math.round(56 * shade * boltDark);
        g = Math.round(60 * shade * boltDark);
        b = Math.round(64 * shade * boltDark);
        rough = Math.max(0.32, Math.min(0.68, 0.44 + (0.5 - scuff) * 0.12));
        hVal = isBolt ? -0.30 : (brush * 0.06 + scuff * 0.04);
      }

      dA[idx]     = Math.max(0, Math.min(255, r));
      dA[idx + 1] = Math.max(0, Math.min(255, g));
      dA[idx + 2] = Math.max(0, Math.min(255, b));
      dA[idx + 3] = 255;

      const rByte = Math.round(Math.max(0.15, Math.min(0.95, rough)) * 255);
      dR[idx] = dR[idx + 1] = dR[idx + 2] = rByte;
      dR[idx + 3] = 255;

      heightField[y * width + x] = hVal;
    }
  }

  ctxA.putImageData(imgA, 0, 0);
  ctxR.putImageData(imgR, 0, 0);
  const cNorm = buildNormalCanvas(heightField, size, 0.75);

  return {
    map: makeCanvasTexture(cAlbedo, THREE.SRGBColorSpace, false),
    roughnessMap: makeCanvasTexture(cRough, THREE.NoColorSpace, false),
    normalMap: makeCanvasTexture(cNorm, THREE.NoColorSpace, false),
  };
}
