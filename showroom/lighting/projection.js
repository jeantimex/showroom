// Approximate the first surface hit by a reflection using the hall envelope.
// Bounds in metres follow the dominant lights in each hall.
import { ShaderChunk, Vector2, Vector3 } from 'three'

// Trace the same sunlight ray to the roof on both the floor and body.
// A wider penumbra at floor level accounts for the longer travel distance.
// Clear sun keeps crisp edges. Its colour is shared by the room and the car.
export const skylight = `
  uniform float sunlight;
  const vec3 sunColor=vec3(1.,.82,.55);
  vec2 stripCoverage(vec2 d, vec2 halfWidth, float rise, float feather){
    vec2 blur=vec2(.019+feather+.024*max(0.,rise-.35));
    return smoothstep(-blur,blur,d+halfWidth)-smoothstep(-blur,blur,d-halfWidth);
  }
  // The 40 x 70 mm glazing bars sit halfway between the concrete beams.
  // Blur both edges of each strip so narrow shadows fade as they spread.
  float glazingLight(vec3 point, vec2 slope, float feather){
    float rise=4.92-point.y;
    vec2 hit=point.xz+slope*rise;
    vec2 d=abs(mod(hit,1.8)-.9);
    vec2 halfWidth=.02+.035*abs(slope);
    vec2 clear=1.-stripCoverage(d,halfWidth,rise,feather);
    return clear.x*clear.y;
  }
  // Two rows of five twin-tube lights, using the mounted fixture envelope.
  float fixtureLight(vec3 point, vec2 slope, float feather){
    float rise=4.515-point.y;
    if(rise<0.)return 1.;
    vec2 hit=point.xz+slope*rise;
    float bay=clamp(floor(hit.y/1.8+.5),-2.,2.);
    vec2 d=abs(vec2(abs(hit.x)-1.8,hit.y-1.8*bay));
    vec2 halfWidth=vec2(.037,.84)+.032*abs(slope);
    vec2 covered=stripCoverage(d,halfWidth,rise,feather);
    return 1.-covered.x*covered.y;
  }
  float roofLight(vec3 point, vec2 slope, float feather){
    float distanceToRoof=max(0.,4.73-point.y);
    vec2 grid=abs(fract((point.xz+distanceToRoof*slope)/1.8+.5)-.5)*1.8;
    float width=mix(.055+.045*distanceToRoof,.03+.012*distanceToRoof,sunlight);
    vec2 clear=smoothstep(vec2(.018-feather),vec2(width+feather),grid);
    float light=clear.x*clear.y;
    if(sunlight>0.){
      float detail=glazingLight(point,slope,feather)*fixtureLight(point,slope,feather);
      light*=mix(1.,detail,sunlight);
    }
    return light;
  }
  float roofLight(vec3 point, vec2 slope){
    return roofLight(point,slope,0.);
  }
`

const rooms = {
  alpine: [
    [-10.8, 0, -10.8],
    [10.8, 4.57, 10.8],
  ],
  vector: [
    [-7, 0, -15.85],
    [7, 4.88, 15.85],
  ],
  garage: [
    [-18.5, 0, -8.93],
    [13.5, 3.02, 27],
  ],
  rotunda: [
    [-10.72, 0, -10.72],
    [10.72, 4.36, 10.72],
  ],
}

// A single uniform set per car keeps glass, paint and trim aligned across
// room switches. The flat lighting override bypasses projection entirely.
export function roomProjection(root) {
  const uniforms = root.userData.roomProjection ?? {
    roomMin: { value: new Vector3() },
    roomMax: { value: new Vector3() },
    roomRadius: { value: 0 },
    daylightSlope: { value: new Vector2() },
    sunlight: { value: 0 },
    lampPeak: { value: 0 },
    ambience: { value: Array.from({ length: 9 }, () => new Vector3()) },
    ambienceGain: { value: new Vector3(1, 1, 1) },
  }
  root.userData.roomProjection = uniforms
  let last
  return (id, sun) => {
    if (id && sun) uniforms.daylightSlope.value.copy(sun)
    else uniforms.daylightSlope.value.set(0, 0)
    if (id === last) return
    last = id
    const bounds = rooms[id]
    uniforms.roomMin.value.fromArray(bounds?.[0] ?? [0, 0, 0])
    uniforms.roomMax.value.fromArray(bounds?.[1] ?? [0, 0, 0])
    // Brightest lamp a varnish reflection should show. Zero leaves it unlimited.
    uniforms.lampPeak.value = id === 'garage' ? 6 : 0
    uniforms.roomRadius.value = id === 'rotunda' ? uniforms.roomMax.value.x : 0
  }
}

const chunk = ShaderChunk.envmap_physical_pars_fragment.replace(
  'envMapRotation * reflectVec',
  'envMapRotation * roomRay(reflectVec,roughness)',
)

export function installProjection(shader, root) {
  if (!root.userData.roomProjection) roomProjection(root)
  Object.assign(shader.uniforms, root.userData.roomProjection)
  shader.vertexShader =
    'varying vec3 roomPoint;\n' +
    shader.vertexShader.replace(
      '#include <project_vertex>',
      `
    roomPoint=(modelMatrix*vec4(transformed,1.)).xyz;
    #include <project_vertex>
   `,
    )
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <envmap_physical_pars_fragment>',
    `
    varying vec3 roomPoint;
    uniform vec3 roomMin,roomMax;
    uniform float roomRadius,lampPeak;
    uniform vec3 ambience[9],ambienceGain;
    uniform vec2 daylightSlope;
    ${skylight}
    vec3 roomRay(vec3 ray,float rough){
      if(roomMax.y==0. || rough>=.6)return ray;
      vec3 bounds=mix(roomMin,roomMax,step(vec3(0.),ray));
      vec3 hit=abs(bounds-roomPoint)/max(abs(ray),vec3(.0001));
      float wall=min(hit.x,hit.z);
      if(roomRadius>0.){
        // Positive root of the ray/cylinder intersection. The car is inside.
        float a=dot(ray.xz,ray.xz);
        float b=dot(roomPoint.xz,ray.xz);
        float c=dot(roomPoint.xz,roomPoint.xz)-roomRadius*roomRadius;
        wall=(sqrt(max(0.,b*b-a*c))-b)/max(a,.000001);
        if(a<.000001)wall=hit.y;
      }
      // Look up the intersection from the one-metre capture height.
      vec3 local=roomPoint+ray*min(hit.y,wall)-vec3(0.,1.,0.);
      return normalize(mix(normalize(local),ray,smoothstep(.15,.6,rough)));
    }
    ${chunk}
   `,
  )
}
