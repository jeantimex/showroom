import {
  Box3, BufferGeometry, LinearMipmapLinearFilter, Matrix4, Vector2,
} from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

// The probe renders only into a texture. The original floor still draws its
// albedo, baked lighting, normals and roughness using its own geometry and UVs.
export function createWetFloor(floorMesh, {
  height, strength = 1, maxResolution = 1024,
} = {}) {
  const bounds = new Box3().setFromObject(floorMesh);
  const surfaceY = height ?? bounds.max.y;
  const mirror = new Reflector(new BufferGeometry(), {
    textureWidth: 16, textureHeight: 16, clipBias: 0.001, multisample: 0,
  });
  mirror.rotation.x = -Math.PI / 2;
  mirror.position.y = surfaceY;
  mirror.updateMatrixWorld(true);
  const inverseMirror = mirror.matrixWorld.clone().invert();
  const target = mirror.getRenderTarget();
  target.texture.generateMipmaps = true;
  target.texture.minFilter = LinearMipmapLinearFilter;
  const uniforms = {
    floorReflection: { value: target.texture },
    floorProjection: { value: new Matrix4() },
    floorSurfaceY: { value: surfaceY },
    floorReflectionGain: { value: strength },
    floorMipCount: { value: 10 },
    floorField: { value: floorMesh.userData.floorField ?? null },
  };
  const originalMaterial = floorMesh.material;
  const materials = (Array.isArray(originalMaterial) ? originalMaterial : [originalMaterial]).map(source => {
    const material = source.clone();
    const sourceCacheKey = source.customProgramCacheKey();
    material.customProgramCacheKey = () => sourceCacheKey + '-wet-road-1';
    material.onBeforeCompile = (shader, renderer) => {
      source.onBeforeCompile.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform mat4 floorProjection;
          varying vec4 wetClip;
          varying vec3 wetWorld;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          wetWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
          wetClip = floorProjection * vec4(wetWorld, 1.0);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec4 wetClip;
          varying vec3 wetWorld;
          uniform sampler2D floorReflection;
          uniform float floorSurfaceY;
          uniform float floorReflectionGain;
          uniform float floorMipCount;
          uniform sampler2D floorField;
          vec3 capturedFloorLight(float index, vec2 plane) {
            index = mod(index, 16.0);
            float angle = index * (2.0 * PI / 16.0);
            vec2 bearing = vec2(cos(angle), sin(angle));
            vec2 right = vec2(-bearing.y, bearing.x);
            vec2 uv = 0.5 + vec2(dot(plane, right), dot(plane, bearing)) / 60.0;
            vec2 tile = vec2(mod(index, 4.0), floor(index / 4.0));
            mat2 worldToTile = transpose(mat2(right, bearing)) / 240.0;
            return textureGrad(floorField, (tile + clamp(uv,.002,.998)) / 4.0,
              worldToTile * dFdx(plane), worldToTile * dFdy(plane)).rgb * 8.0;
          }`)
        .replace('#include <opaque_fragment>', `
          if (abs(wetWorld.y - floorSurfaceY) < 0.045 && wetClip.w > 0.0) {
            vec3 viewRay = normalize(cameraPosition - wetWorld);
            float cosNV = clamp(viewRay.y, 0.0, 1.0);
            float surfaceRoughness = 0.26;
            vec2 disturbance = vec2(0.0);
            #ifdef STANDARD
              surfaceRoughness = clamp(roughnessFactor, 0.02, 1.0);
              vec3 flatViewNormal = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
              disturbance = (normal - flatViewNormal).xy;
            #endif
            float wetness = 1.0 - smoothstep(0.16, 0.86, surfaceRoughness);
            vec2 uv = wetClip.xy / wetClip.w;
            uv += clamp(disturbance, -0.6, 0.6) * (0.010 + 0.012 * (1.0 - wetness));
            vec2 margin = min(uv, 1.0 - uv);
            float valid = smoothstep(0.0, 0.015, min(margin.x, margin.y));
            float lod = clamp(1.1 + surfaceRoughness * floorMipCount * 1.25, 0.0, floorMipCount);
            vec3 reflected = textureLod(floorReflection, clamp(uv, 0.0, 1.0), lod).rgb;
            float fresnel = 0.028 + 0.972 * pow(1.0 - cosNV, 5.0);
            float coverage = wetness * valid;
            #ifdef STANDARD
              // Replace the static IBL specular here: the planar view already
              // contains the environment as well as the actual car.
              outgoingLight -= reflectedLight.indirectSpecular * coverage;
            #endif
            outgoingLight = mix(max(outgoingLight, vec3(0.0)), reflected,
              clamp(fresnel * coverage * floorReflectionGain, 0.0, 1.0));
            ${floorMesh.userData.floorField ? `
            // Shallow angles gather fluorescent light outside the planar
            // camera's frustum. Interpolate the source asphalt's response to
            // static lighting captured in 16 azimuths. The car and analytical
            // punctual specular lights were excluded from the captures.
            float az = fract(atan(-viewRay.z, viewRay.x) / (2.0 * PI)) * 16.0;
            vec2 plane = vec2(wetWorld.x, -wetWorld.z);
            vec3 staticFloor = mix(capturedFloorLight(floor(az), plane),
              capturedFloorLight(floor(az) + 1.0, plane), fract(az));
            #ifdef USE_ROUGHNESSMAP
              // Restore the high-frequency variation of the full-size source
              // map above the spatial resolution of the lighting atlas.
              float meanRoughness = textureLod(roughnessMap, vRoughnessMapUv, 3.3).g;
              staticFloor *= clamp(1.0 + 6.0 * (surfaceRoughness - meanRoughness), 0.23, 1.8);
            #endif
            float warmLamp = smoothstep(0.25, 1.0, reflected.r - reflected.b);
            vec3 liveFloor = mix(staticFloor, reflected, (0.13 + 0.35 * warmLamp) * coverage * fresnel);
            #ifdef STANDARD
              liveFloor += 1.5 * reflectedLight.directSpecular;
            #endif
            outgoingLight = mix(outgoingLight, liveFloor, 1.0 - smoothstep(0.07, 0.24, cosNV));
            ` : ''}
          }
          #include <opaque_fragment>`);
    };
    return material;
  });
  floorMesh.material = Array.isArray(originalMaterial) ? materials : materials[0];
  const bufferSize = new Vector2();
  return {
    update(renderer, scene, camera) {
      if (!floorMesh.visible) return;
      renderer.getDrawingBufferSize(bufferSize);
      const scale = Math.min(1, maxResolution / Math.max(bufferSize.x, bufferSize.y, 1));
      const width = Math.max(1, Math.round(bufferSize.x * scale));
      const pixelHeight = Math.max(1, Math.round(bufferSize.y * scale));
      if (target.width !== width || target.height !== pixelHeight) {
        target.setSize(width, pixelHeight);
        uniforms.floorMipCount.value = Math.log2(Math.max(width, pixelHeight));
      }
      camera.updateWorldMatrix(true, false);
      floorMesh.visible = false;
      try {
        mirror.onBeforeRender(renderer, scene, camera);
        uniforms.floorProjection.value.copy(mirror.material.uniforms.textureMatrix.value).multiply(inverseMirror);
      } finally {
        floorMesh.visible = true;
      }
    },
    dispose() {
      floorMesh.material = originalMaterial;
      for (const material of materials) material.dispose();
      mirror.dispose();
      mirror.geometry.dispose();
    },
  };
}
