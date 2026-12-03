import * as THREE from 'three';

/**
 * Creates a panoramic Malibu coastal vista outside the -Z window wall:
 * - Procedural sky (daylight blue, golden Malibu sunset, starry coastal night)
 * - Pacific Ocean horizon with sunlight/moonlight shimmer
 * - Layered distant coastal mountains (Santa Monica / Point Dume)
 * - Twinkling distant coastline city lights at dusk & night
 */
export function createMalibuVista() {
  const uniforms = {
    uDayFactor: { value: 0.85 },    // 0 = Night, 0.35 = Sunset, 1.0 = Bright Day
    uSunDir: { value: new THREE.Vector3(-0.34, 0.42, -0.84).normalize() },
    uTime: { value: 4.2 },
  };

  const vertexShader = /* glsl */ `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    precision highp float;
    uniform float uDayFactor;
    uniform vec3 uSunDir;
    uniform float uTime;
    varying vec3 vWorldPos;

    // --- afl_ext "Very fast procedural ocean" (Shadertoy MdXyzX, MIT License) ---
    #define DRAG_MULT 0.30
    #define WATER_DEPTH 0.60
    #define ITERATIONS_RAYMARCH 10
    #define ITERATIONS_NORMAL 22

    float hash11(float p) {
      p = fract(p * 0.1031);
      p *= p + 33.33;
      p *= p + p;
      return fract(p);
    }

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float noise1D(float x) {
      float i = floor(x);
      float f = fract(x);
      float u = f * f * (3.0 - 2.0 * f);
      return mix(hash11(i), hash11(i + 1.0), u);
    }

    float fbm1D(float x) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 5; i++) {
        v += a * noise1D(x);
        x *= 2.04;
        a *= 0.5;
      }
      return v;
    }

    float noise2D(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
        mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    vec2 wavedx(vec2 position, vec2 direction, float frequency, float timeshift) {
      float x = dot(direction, position) * frequency + timeshift;
      float wave = exp(sin(x) - 1.0);
      float dx = wave * cos(x);
      return vec2(wave, -dx);
    }

    float getwaves(vec2 position, int iterations) {
      float wavePhaseShift = length(position) * 0.1;
      float iter = 0.0;
      float frequency = 1.0;
      float timeMultiplier = 2.0;
      float weight = 1.0;
      float sumOfValues = 0.0;
      float sumOfWeights = 0.0;
      for (int i = 0; i < 24; i++) {
        if (i >= iterations) break;
        vec2 p = vec2(sin(iter), cos(iter));
        vec2 res = wavedx(position, p, frequency, uTime * timeMultiplier + wavePhaseShift);
        position += p * res.y * weight * DRAG_MULT;
        sumOfValues += res.x * weight;
        sumOfWeights += weight;
        weight = mix(weight, 0.0, 0.2);
        frequency *= 1.18;
        timeMultiplier *= 1.07;
        iter += 1232.399963;
      }
      return sumOfValues / sumOfWeights;
    }

    float raymarchwater(vec3 cam, vec3 start, vec3 end, float depth) {
      vec3 pos = start;
      vec3 dir = normalize(end - start);
      for (int i = 0; i < 32; i++) {
        float height = getwaves(pos.xz, ITERATIONS_RAYMARCH) * depth - depth;
        if (height + 0.01 > pos.y) {
          return distance(pos, cam);
        }
        pos += dir * (pos.y - height);
      }
      return distance(start, cam);
    }

    vec3 waterNormal(vec2 pos, float e, float depth) {
      vec2 ex = vec2(e, 0.0);
      float H = getwaves(pos.xy, ITERATIONS_NORMAL) * depth;
      vec3 a = vec3(pos.x, H, pos.y);
      return normalize(
        cross(
          a - vec3(pos.x - e, getwaves(pos.xy - ex.xy, ITERATIONS_NORMAL) * depth, pos.y),
          a - vec3(pos.x, getwaves(pos.xy + ex.yx, ITERATIONS_NORMAL) * depth, pos.y + e)
        )
      );
    }

    float intersectPlane(vec3 origin, vec3 direction, vec3 point, vec3 norm) {
      return clamp(dot(point - origin, norm) / dot(direction, norm), -1.0, 9991999.0);
    }

    // --- Physical Rayleigh + Mie + Ozone Atmospheric Scattering (Bruneton Earth parameters) ---
    const float R_EARTH = 6360e3;
    const float R_ATMO  = 6420e3;
    const vec3  BETA_R  = vec3(5.802e-6, 13.558e-6, 33.1e-6);
    const vec3  BETA_M  = vec3(3.996e-6);
    const vec3  BETA_ME = vec3(4.440e-6);
    const vec3  BETA_O  = vec3(0.650e-6, 1.881e-6, 0.085e-6);

    vec2 raySphere(vec3 ro, vec3 rd, float rad) {
      float b = dot(ro, rd);
      float c = dot(ro, ro) - rad * rad;
      float d = b * b - c;
      if (d < 0.0) return vec2(1e9, -1e9);
      float s = sqrt(d);
      return vec2(-b - s, -b + s);
    }

    vec3 atmoDensity(float h) {
      float dr = exp(-max(h, 0.0) / 8000.0);
      float dm = exp(-max(h, 0.0) / 1200.0);
      float do3 = max(0.0, 1.0 - abs(h - 25000.0) / 15000.0);
      return vec3(dr, dm, do3);
    }

    vec3 sunTransmittance(vec3 pos, vec3 sunDir) {
      vec2 hit = raySphere(pos, sunDir, R_ATMO);
      if (hit.y <= 0.0) return vec3(0.0);
      // Check Earth occlusion
      vec2 earthHit = raySphere(pos, sunDir, R_EARTH - 500.0);
      if (earthHit.x > 0.0 && earthHit.x < hit.y) return vec3(0.0);
      float stepLen = hit.y / 4.0;
      vec3 od = vec3(0.0);
      for (int i = 0; i < 4; i++) {
        vec3 p = pos + sunDir * ((float(i) + 0.5) * stepLen);
        od += atmoDensity(length(p) - R_EARTH) * stepLen;
      }
      vec3 tau = BETA_R * od.x + BETA_ME * od.y + BETA_O * od.z;
      return exp(-tau);
    }

    float getSun(vec3 dir, vec3 sundir) {
      return pow(max(0.0, dot(dir, sundir)), 720.0) * 210.0;
    }

    vec3 evalSky(vec3 dir, vec3 sunDir, float night) {
      vec3 rd = normalize(vec3(dir.x, max(dir.y, 0.002), dir.z));
      vec3 ro = vec3(0.0, R_EARTH + 40.0, 0.0);
      vec2 hit = raySphere(ro, rd, R_ATMO);
      float tMax = hit.y;
      float stepLen = tMax / 8.0;

      float cosTheta = dot(rd, sunDir);
      float phaseR = 0.0596831 * (1.0 + cosTheta * cosTheta); // 3 / (16 * pi)
      float g = 0.78;
      float g2 = g * g;
      float phaseM = 0.0795775 * ((1.0 - g2) / pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));

      vec3 odView = vec3(0.0);
      vec3 sumR = vec3(0.0);
      vec3 sumM = vec3(0.0);
      for (int i = 0; i < 8; i++) {
        vec3 p = ro + rd * ((float(i) + 0.5) * stepLen);
        float h = length(p) - R_EARTH;
        vec3 d = atmoDensity(h) * stepLen;
        odView += d;
        vec3 tView = exp(-(BETA_R * odView.x + BETA_ME * odView.y + BETA_O * odView.z));
        vec3 tSun = sunTransmittance(p, sunDir);
        vec3 atten = tView * tSun;
        sumR += d.x * atten;
        sumM += d.y * atten;
      }

      // Physical solar irradiance + multi-scattering blue fill (eliminates single-scattering yellow-green horizon tint)
      float sunVis = smoothstep(-0.08, 0.04, sunDir.y);
      vec3 sky = (sumR * BETA_R * phaseR + sumM * BETA_M * phaseM) * 20.0;
      // Approximate 2nd-order Rayleigh multi-scattering (pure sky blue fill that Bruneton's LUT adds at low sun)
      vec3 msBlue = vec3(0.16, 0.36, 0.78) * smoothstep(-0.04, 0.28, sunDir.y) * 0.28;
      sky += msBlue;
      // Physical clear-sky constraint: real skies are blue (B>G>R) or warm golden (R>G>B), never green-peaked!
      float maxRB = max(sky.r, sky.b);
      float minRB = min(sky.r, sky.b);
      sky.g = min(sky.g, mix(minRB, maxRB, 0.76));

      // Add solar disc attenuated by real atmospheric transmittance (warm golden-orange near horizon)
      vec3 discTrans = sunTransmittance(ro, sunDir);
      discTrans.g = min(discTrans.g, mix(min(discTrans.r, discTrans.b), max(discTrans.r, discTrans.b), 0.72));
      sky += discTrans * getSun(dir, sunDir) * 0.09 * sunVis;

      // Pitch-black midnight floor (realistic when viewed from a brightly lit indoor garage)
      float el = max(dir.y, 0.0);
      vec3 nightSky = mix(vec3(0.0025, 0.0035, 0.0065), vec3(0.0006, 0.0010, 0.0022), pow(clamp(el * 2.5, 0.0, 1.0), 0.65));
      return sky + nightSky * (0.2 + 0.8 * night);
    }

    void main() {
      vec3 dir = normalize(vWorldPos - vec3(0.0, 1.45, 0.0));
      float az = atan(dir.x, -dir.z);
      float el = dir.y;

      float day = smoothstep(0.32, 0.78, uDayFactor);
      float sunset = smoothstep(0.04, 0.34, uDayFactor) * (1.0 - smoothstep(0.38, 0.78, uDayFactor));
      float night = 1.0 - smoothstep(0.02, 0.36, uDayFactor);
      float daySun = smoothstep(-0.04, 0.08, uSunDir.y);
      vec3 sunDir = normalize(uSunDir);

      // --- 1. SKY (Physical Bruneton Rayleigh + Mie + Ozone scattering) ---
      vec3 sky = evalSky(dir, sunDir, night);

      if (night > 0.05 && el > 0.03) {
        vec2 starCell = floor(vec2(az * 140.0, el * 140.0));
        float st = hash21(starCell);
        if (st > 0.993) {
          float bright = (st - 0.993) / 0.007;
          sky += vec3(0.85, 0.92, 1.0) * bright * night * smoothstep(0.03, 0.12, el) * 0.85;
        }
      }

      // --- 2. RAYMARCHED MdXyzX PACIFIC OCEAN BELOW HORIZON ---
      vec3 col = sky;
      float horizonY = -0.004;
      if (el < horizonY) {
        vec3 oceanCam = vec3(0.0, 4.2, 0.0);
        vec3 waterPlaneHigh = vec3(0.0, 0.0, 0.0);
        vec3 waterPlaneLow  = vec3(0.0, -WATER_DEPTH, 0.0);

        float highHit = intersectPlane(oceanCam, dir, waterPlaneHigh, vec3(0.0, 1.0, 0.0));
        float lowHit  = intersectPlane(oceanCam, dir, waterPlaneLow,  vec3(0.0, 1.0, 0.0));
        vec3 highPos = oceanCam + dir * highHit;
        vec3 lowPos  = oceanCam + dir * lowHit;

        float dist = raymarchwater(oceanCam, highPos, lowPos, WATER_DEPTH);
        vec3 waterHitPos = oceanCam + dir * dist;

        vec3 N = waterNormal(waterHitPos.xz, 0.012, WATER_DEPTH);
        N = mix(N, vec3(0.0, 1.0, 0.0), 0.82 * min(1.0, sqrt(dist * 0.012) * 1.15));

        float fresnel = 0.04 + 0.96 * pow(1.0 - max(0.0, dot(N, -dir)), 5.0);
        vec3 R = normalize(reflect(dir, N));
        R.y = abs(R.y);

        vec3 reflection = evalSky(R, sunDir, night);
        vec3 scatterCol =
          vec3(0.018, 0.078, 0.14) * day +
          vec3(0.024, 0.038, 0.062) * sunset +
          vec3(0.0005, 0.0012, 0.0025) * night;
        vec3 scattering = scatterCol * (0.25 + (waterHitPos.y + WATER_DEPTH) / WATER_DEPTH);

        // Physically attenuated MdXyzX sun reflection on wave crests
        vec3 sunTrans = sunTransmittance(vec3(0.0, R_EARTH + 40.0, 0.0), sunDir);
        vec3 sunSpec = sunTrans * getSun(R, sunDir) * 0.06 * daySun;

        vec3 ocean = fresnel * reflection + scattering + sunSpec;

        float mist = exp(-abs(el - horizonY) * 95.0);
        ocean = mix(ocean, sky * 0.94, mist * 0.55);
        col = ocean;
      }

      // --- 3. DISTANT COASTAL MOUNTAINS / MALIBU HEADLANDS ---
      float headlandMask = smoothstep(-0.08, -0.45, az) + 0.55 * smoothstep(0.32, 0.72, az);
      float mFar = horizonY + (0.012 + 0.058 * fbm1D(az * 3.8 + 1.4)) * clamp(headlandMask + 0.22, 0.0, 1.15);
      float mNear = horizonY + (0.006 + 0.042 * fbm1D(az * 6.2 + 7.9)) * clamp(headlandMask, 0.0, 1.0);

      if (el < mFar && el >= horizonY - 0.002) {
        vec3 mCol = mix(vec3(0.0015, 0.0020, 0.0032), vec3(0.28, 0.34, 0.42), day) * (1.0 - sunset * 0.4);
        col = mix(mCol, sky, 0.48 * day + 0.35 * sunset);
      }

      if (el < mNear && el >= horizonY - 0.004) {
        vec3 mCol = mix(vec3(0.0008, 0.0012, 0.0020), vec3(0.16, 0.20, 0.24), day) * (1.0 - sunset * 0.4);
        col = mix(mCol, sky, 0.22 * day + 0.16 * sunset);
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  // Wide curved panoramic cylinder outside the -Z window wall (R = 54m, tall enough for any upward/downward tilt)
  const geom = new THREE.CylinderGeometry(54, 54, 46, 64, 1, true, Math.PI * 0.55, Math.PI * 0.9);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    side: THREE.BackSide,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'MalibuVista';
  mesh.position.set(0, 6.0, -2.0);
  mesh.renderOrder = -10;

  return { mesh, uniforms };
}

/**
 * Creates 5 soft volumetric sunbeam shafts streaming inward from the 5 double-pane windows
 * onto the weathered concrete garage floor, with view-angle edge fading and dust shimmer.
 */
export function createSunbeamShafts() {
  const group = new THREE.Group();
  group.name = 'Sunbeams';

  const uniforms = {
    uColor: { value: new THREE.Color(1.0, 0.93, 0.80) },
    uOpacity: { value: 0.14 },
  };

  const vertexShader = /* glsl */ `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDirW;
    void main() {
      vUv = uv;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vNormalW = normalize(mat3(modelMatrix) * normal);
      vViewDirW = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    precision highp float;
    uniform vec3 uColor;
    uniform float uOpacity;
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDirW;

    void main() {
      // Fade cleanly at both ends (near window & near floor) and softly at side edges
      float along = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
      float across = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
      // Soft Fresnel fade so grazing planes never show hard geometric edges
      float ndotv = abs(dot(normalize(vNormalW), normalize(vViewDirW)));
      float edgeSoft = pow(ndotv, 0.85);
      // Subtle sunbeam striations (window mullion & atmospheric ray streaks)
      float streak = 0.82 + 0.18 * sin(vUv.x * 18.85) * sin(vUv.x * 6.283);
      float alpha = along * across * edgeSoft * streak * uOpacity;
      if (alpha < 0.001) discard;
      gl_FragColor = vec4(uColor * alpha, alpha);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });

  // 5 window bays along X: -10.6, -5.3, 0.0, 5.3, 10.6
  // Each shaft starts at the window opening (Y ~ 1.65, Z ~ -7.45) and angles diagonally inward/downward
  const bayCenters = [-10.6, -5.3, 0.0, 5.3, 10.6];
  const shaftLength = 7.4;
  const shaftWidth = 4.2;

  for (const bx of bayCenters) {
    // 2 crossed soft volumetric planes per window bay so the shaft has soft 3D depth from every camera angle
    for (const tiltOffset of [-0.14, 0.14]) {
      const planeGeom = new THREE.PlaneGeometry(shaftWidth, shaftLength);
      // Shift geometry so y=0 is at the window and y=+shaftLength extends into the room
      planeGeom.translate(0, shaftLength * 0.5, 0);
      const beam = new THREE.Mesh(planeGeom, mat);
      // Anchor at the lower-middle of each window opening (Three.js Z = -(7.0 + tan(15deg)*1.65) = -7.44)
      beam.position.set(bx, 1.72 + tiltOffset * 0.6, -7.40);
      // Angle downward and inward (+Z) into the garage, matching the sun's diagonal rays
      beam.rotation.order = 'YXZ';
      beam.rotation.y = -0.22;              // slight diagonal angle toward -X
      beam.rotation.x = Math.PI * 0.63 + tiltOffset * 0.35; // streaming down onto the floor
      beam.renderOrder = 5;
      group.add(beam);
    }
  }

  return { group, uniforms };
}
