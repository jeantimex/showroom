import * as THREE from 'three';

/**
 * Adds real-time HDR planar reflections to a horizontal floor mesh at y = 0,
 * modulated by the floor's PBR roughness map, normal map micro-distortion, and Schlick Fresnel.
 */
export function attachPlanarReflection(floorMesh, material, { resolution = 1024, strength = 0.62 } = {}) {
  const renderTarget = new THREE.WebGLRenderTarget(resolution, resolution, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
  });

  const virtualCamera = new THREE.PerspectiveCamera();
  const textureMatrix = new THREE.Matrix4();

  const reflectorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const normal = new THREE.Vector3(0, 1, 0);
  const reflectorWorldPosition = new THREE.Vector3(0, 0, 0);
  const cameraWorldPosition = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const lookAtPosition = new THREE.Vector3(0, 0, -1);
  const view = new THREE.Vector3();
  const target = new THREE.Vector3();
  const up = new THREE.Vector3();

  const uniforms = {
    uReflectMap: { value: renderTarget.texture },
    uTextureMatrix: { value: textureMatrix },
    uReflectStrength: { value: strength },
  };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uReflectMap = uniforms.uReflectMap;
    shader.uniforms.uTextureMatrix = uniforms.uTextureMatrix;
    shader.uniforms.uReflectStrength = uniforms.uReflectStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform mat4 uTextureMatrix;
        varying vec4 vReflectUv;
        varying vec3 vWorldPosReflect;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 wpReflect = modelMatrix * vec4(transformed, 1.0);
        vWorldPosReflect = wpReflect.xyz;
        vReflectUv = uTextureMatrix * wpReflect;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uReflectMap;
        uniform float uReflectStrength;
        varying vec4 vReflectUv;
        varying vec3 vWorldPosReflect;`
      )
      .replace(
        '#include <dithering_fragment>',
        `
        // Real-time planar reflection blended by Fresnel and floor roughness
        vec2 reflUv = vReflectUv.xy / max(vReflectUv.w, 0.0001);
        // Subtle distortion from floor normal map
        vec2 normalJitter = normal.xz * (0.012 + roughnessFactor * 0.018);
        reflUv = clamp(reflUv + normalJitter, vec2(0.002), vec2(0.998));

        // 5-tap roughness-scaled blur for soft satin-matte weathered concrete sheen
        float blurR = roughnessFactor * 0.022;
        vec3 reflCol = texture2D(uReflectMap, reflUv).rgb * 0.36;
        reflCol += texture2D(uReflectMap, clamp(reflUv + vec2( blurR,  blurR * 0.7), 0.002, 0.998)).rgb * 0.16;
        reflCol += texture2D(uReflectMap, clamp(reflUv + vec2(-blurR,  blurR * 0.7), 0.002, 0.998)).rgb * 0.16;
        reflCol += texture2D(uReflectMap, clamp(reflUv + vec2( blurR, -blurR * 0.7), 0.002, 0.998)).rgb * 0.16;
        reflCol += texture2D(uReflectMap, clamp(reflUv + vec2(-blurR, -blurR * 0.7), 0.002, 0.998)).rgb * 0.16;

        vec3 viewDirW = normalize(cameraPosition - vWorldPosReflect);
        float ndotv = clamp(dot(vec3(0.0, 1.0, 0.0), viewDirW), 0.0, 1.0);
        float fresnel = 0.05 + 0.95 * pow(1.0 - ndotv, 4.0);
        float glossMask = clamp(1.0 - roughnessFactor * 0.85, 0.0, 1.0);
        float reflWeight = fresnel * glossMask * uReflectStrength;

        // Subtle diffused reflection sheen over weathered workshop concrete
        gl_FragColor.rgb = mix(gl_FragColor.rgb, max(gl_FragColor.rgb, reflCol * 0.65), reflWeight * 0.40)
                         + reflCol * reflWeight * 0.25;

        #include <dithering_fragment>`
      );
  };
  material.needsUpdate = true;

  function update(renderer, scene, camera) {
    reflectorWorldPosition.set(0, 0, 0);
    cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);
    if (cameraWorldPosition.y <= 0.005) return;

    rotationMatrix.extractRotation(camera.matrixWorld);
    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);

    view.subVectors(reflectorWorldPosition, cameraWorldPosition);
    view.reflect(normal).negate();
    view.add(reflectorWorldPosition);

    target.subVectors(reflectorWorldPosition, lookAtPosition);
    target.reflect(normal).negate();
    target.add(reflectorWorldPosition);

    up.set(0, 1, 0).applyMatrix4(rotationMatrix);
    up.reflect(normal);

    virtualCamera.position.copy(view);
    virtualCamera.up.copy(up);
    virtualCamera.lookAt(target);
    virtualCamera.fov = camera.fov;
    virtualCamera.aspect = camera.aspect;
    virtualCamera.near = camera.near;
    virtualCamera.far = camera.far;
    virtualCamera.updateMatrixWorld();
    virtualCamera.updateProjectionMatrix();

    textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    textureMatrix.multiply(virtualCamera.projectionMatrix);
    textureMatrix.multiply(virtualCamera.matrixWorldInverse);

    const prevTarget = renderer.getRenderTarget();
    const prevXrEnabled = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    floorMesh.visible = false;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;

    renderer.setRenderTarget(renderTarget);
    renderer.clear();
    renderer.render(scene, virtualCamera);

    floorMesh.visible = true;
    renderer.xr.enabled = prevXrEnabled;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.setRenderTarget(prevTarget);
  }

  return {
    uniforms,
    update,
    dispose: () => renderTarget.dispose(),
  };
}
