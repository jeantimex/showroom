import { ShaderChunk } from 'three';

// The lower proxy ceiling tracks the suspended fluorescent tubes in the source
// scene. The horizontal extents follow the actual garage walls. All values are
// in exported Three.js world coordinates.
const parallaxFunctions = `
  varying vec3 garageSurfacePosition;
  vec3 garageProbeDirection(vec3 ray, float roughness) {
    const vec3 probePosition = vec3(3.67, 1.20, -13.7);
    const vec3 boxMin = vec3(-23.444, 0.027, -26.866);
    const vec3 boxMax = vec3(23.444, 4.40, 26.866);
    vec3 raySign = step(vec3(0.0), ray);
    vec3 targetWall = mix(boxMin, boxMax, raySign);
    vec3 inverseRay = mix(vec3(-1.0), vec3(1.0), raySign) / max(abs(ray), vec3(0.00001));
    vec3 surface = clamp(garageSurfacePosition, boxMin, boxMax);
    vec3 distanceToWall = (targetWall - surface) * inverseRay;
    float distanceToHit = max(0.0, min(distanceToWall.x, min(distanceToWall.y, distanceToWall.z)));
    vec3 corrected = normalize(surface + distanceToHit * ray - probePosition);
    // A wide specular lobe spans multiple walls and needs less correction.
    return normalize(mix(corrected, ray, roughness * roughness));
  }
`;

const projectedEnvironment = ShaderChunk.envmap_physical_pars_fragment.replace(
  'vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );',
  `vec3 ray = envMapRotation * garageProbeDirection(reflectVec, roughness);
   vec3 dx = dFdx(ray), dy = dFdy(ray);
   vec4 envMapColor;
   // Integrate sharp reflections across the pixel using a fixed rotated grid.
   // Keep the source roughness, and never accumulate samples across frames.
   if (roughness < 0.24 && max(dot(dx,dx),dot(dy,dy)) > 0.000004) {
     vec3 a = 0.375 * dx + 0.125 * dy;
     vec3 b = 0.125 * dx - 0.375 * dy;
     envMapColor = 0.25 * (
       textureCubeUV(envMap, normalize(ray+a), roughness) +
       textureCubeUV(envMap, normalize(ray-a), roughness) +
       textureCubeUV(envMap, normalize(ray+b), roughness) +
       textureCubeUV(envMap, normalize(ray-b), roughness));
   } else {
     envMapColor = textureCubeUV(envMap, ray, roughness);
   }`,
);
const patched = new WeakSet();

// Call once for each distinct car material after GLTFLoader and material setup.
// r172 samples both base-coat and clearcoat specular through getIBLRadiance.
export function applyCarProbe(material) {
  if (!material?.isMeshStandardMaterial || patched.has(material)) return;
  const previousCompile = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => previousKey + '-garage-local-probe-v1';
  material.onBeforeCompile = function (shader, renderer) {
    previousCompile.call(this, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 garageSurfacePosition;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 probeVertex = vec4(transformed, 1.0);
        #ifdef USE_BATCHING
          probeVertex = batchingMatrix * probeVertex;
        #endif
        #ifdef USE_INSTANCING
          probeVertex = instanceMatrix * probeVertex;
        #endif
        garageSurfacePosition = (modelMatrix * probeVertex).xyz;`);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <envmap_physical_pars_fragment>', parallaxFunctions + projectedEnvironment,
    );
  };
  patched.add(material);
  material.needsUpdate = true;
}
