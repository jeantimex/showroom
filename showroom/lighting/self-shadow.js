// Cache a light-space depth map of the car only. Its opaque surfaces share
// the same geometry as the beauty pass. No extra lamps or direct highlights.
import * as T from 'three'

const maps = new WeakMap()

export function selfShadow(renderer, root) {
  // A 6.6 m span at 2048 gives 3.2 mm per texel. The nose supports
  // and mirror stalks can disappear between samples at half this resolution.
  const size = 2048
  const depth = new T.DepthTexture(size, size)
  depth.compareFunction = T.LessEqualCompare
  depth.minFilter = depth.magFilter = T.LinearFilter
  const target = new T.WebGLRenderTarget(size, size, { depthTexture: depth, format: T.RedFormat })
  const stage = new T.Scene()
  const material = new T.MeshBasicMaterial({ side: T.DoubleSide, colorWrite: false })
  const casters = []
  root.traverseVisible((node) => {
    if (!node.isMesh || node.material.transparent || node.material.visible === false) return
    const proxy = new T.Mesh(node.geometry, material)
    proxy.matrixAutoUpdate = false
    stage.add(proxy)
    casters.push([node, proxy])
  })
  // A cubic volume gives equal scale to the three axes in light space.
  const half = 3.3
  const camera = new T.OrthographicCamera(-half, half, half, -half, 0, 2 * half)
  const centre = new T.Vector3(0, 0.8, 0)
  const matrix = new T.Matrix4()
  const amount = { value: 0 }
  maps.set(root, { carDepth: { value: depth }, lightClip: { value: matrix }, shadowAmount: amount })
  function refresh() {
    root.updateWorldMatrix(true, true)
    for (const [node, proxy] of casters) proxy.matrix.copy(node.matrixWorld)
    const previous = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(target)
      renderer.render(stage, camera)
    } finally {
      renderer.setRenderTarget(previous)
    }
  }
  let last
  return {
    refresh,
    update(id, sun, night, enabled) {
      // Alpine daylight follows the same ray as the floor projection.
      // The other rooms use the dominant overhead opening or lamp bank.
      const daylight = sun && !night
      amount.value = enabled ? (daylight ? 0.48 : night ? 0.22 : 0.34) : 0
      const key = daylight ? 'sun' : id
      if (last === key) return
      const direction = daylight
        ? new T.Vector3(sun.x, 1, sun.y)
        : id === 'rotunda'
          ? new T.Vector3(2.6, 4.5, -1.7)
          : id === 'garage'
            ? new T.Vector3(1.1, 2.2, 0.6)
            : new T.Vector3(0, 1, 0.08)
      camera.position.copy(centre).addScaledVector(direction.normalize(), half)
      camera.lookAt(centre)
      camera.updateMatrixWorld()
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      refresh()
      last = key
    },
    dispose() {
      maps.delete(root)
      material.dispose()
      target.dispose()
    },
  }
}

export function installSelfShadow(shader, root) {
  const uniforms = maps.get(root)
  if (!uniforms) return
  Object.assign(shader.uniforms, uniforms)
  shader.fragmentShader =
    `
    uniform highp sampler2DShadow carDepth;
    uniform mat4 lightClip;
    uniform float shadowAmount;
    // Fraction of the light blocked by the car, before the strength of the lamp.
    float carBlock(vec3 point,vec3 n,vec2 sun){
      vec3 axis=mat3(lightClip)*n;
      float facing=-normalize(axis).z;
      if(facing<=.12 || shadowAmount==0.)return 0.;
      vec3 q=(lightClip*vec4(point,1.)).xyz*.5+.5;
      if(any(greaterThan(abs(q-.5),vec3(.49))))return 0.;
      // Offset each depth comparison along the receiving plane. A single
      // constant bias would leave stripes on sloped paint and curved arches.
      vec2 slope=-axis.xy/axis.z;
      float texel=1./float(textureSize(carDepth,0).x);
      q.z-=texel*(.65+length(slope));
      // Indoor light banks subtend a wider angle than the Alpine sun.
      float spread=dot(sun,sun)>0.?2.2:10.;
      float blocked=0.;
      vec2 direction=vec2(1.,0.);
      vec2 offset;
      // Unroll the fixed kernel so WebGL backends never infer a varying
      // loop bound for hardware depth comparisons.
      #pragma unroll_loop_start
      for ( int i = 0; i < 16; i ++ ) {
        offset=direction*((float(UNROLLED_LOOP_INDEX)+.5)/16.)*texel*spread;
        blocked+=1.-textureLod(carDepth,vec3(q.xy+offset,q.z+dot(offset,slope)),0.);
        direction=mat2(-.73737,.67549,-.67549,-.73737)*direction;
      }
      #pragma unroll_loop_end
      return smoothstep(.12,.65,facing)*blocked/16.;
    }
  ` +
    shader.fragmentShader.replace(
      '#include <aomap_fragment>',
      `
    #include <aomap_fragment>
    vec3 receiver=inverseTransformDirection(normal,viewMatrix);
    float blocked=carBlock(roomPoint,receiver,daylightSlope);
    float shade=shadowAmount*blocked;
    // Roof beams block direct sun, but nearby parts still occlude skylight.
    if(dot(daylightSlope,daylightSlope)>0.)shade*=mix(.4,1.,roofLight(roomPoint,daylightSlope));
    reflectedLight.indirectDiffuse*=1.-shade;
    reflectedLight.indirectSpecular*=1.-.72*shade;
    #ifdef USE_CLEARCOAT
      clearcoatSpecularIndirect*=1.-.48*shade;
    #endif
    if(sunlight>0.){
      IncidentLight sun;
      sun.visible=true;
      vec3 toSun=normalize(vec3(daylightSlope.x,1.,daylightSlope.y));
      sun.direction=normalize(mat3(viewMatrix)*toSun);
      sun.color=sunColor*2.1*sunlight*roofLight(roomPoint,daylightSlope)*(1.-blocked);
      RE_Direct(sun,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
    }
  `,
    )
}
