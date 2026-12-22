import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Separate context and proxy meshes. Never run the floor's reflection callback,
// touch the viewer's materials, or feed a jittered camera back into the viewer.
export function motionPass(canvas) {
  const renderer = new T.WebGLRenderer({ canvas })
  if (!renderer.extensions.has('EXT_color_buffer_float')) {
    renderer.dispose()
    throw Error('Motion inspection requires floating-point WebGL 2 render targets.')
  }
  const target = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  })
  renderer.setClearColor(0, 0)
  const scene = new T.Scene()
  const size = new T.Vector2()
  const view = new T.PerspectiveCamera()
  const vp = new T.Matrix4()
  const proxies = new Map()
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { current: { value: null }, previous: { value: null }, size: { value: size } },
    vertexShader: `
      uniform mat4 previous,current;
      varying vec4 now,then;
      varying vec3 world;
      void main(){
        vec4 p=vec4(position,1.);
        now=current*p;
        then=previous*p;
        world=(modelMatrix*p).xyz;
        gl_Position=now;
      }
    `,
    fragmentShader: `
      varying vec4 now,then;
      varying vec3 world;
      uniform vec2 size;
      void main(){
        // Match the high-camera cutaway in Alpine Hall.
        if(cameraPosition.y>4.1 && world.y>3.6)discard;
        if(then.w<=.00001){gl_FragColor=vec4(0.);return;}
        // Divide AFTER perspective interpolation. Displacement points from
        // this pixel to its previous position, in top-left-origin pixels.
        vec2 delta=(then.xy/then.w-now.xy/now.w)*size*vec2(.5,-.5);
        gl_FragColor=vec4(delta,now.w,1.);
      }
    `,
  })
  const display = new FullScreenQuad(
    new T.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: { motion: { value: target.texture }, range: { value: 4 } },
      vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `
      uniform sampler2D motion;
      uniform float range;
      void main(){
        vec4 data=texelFetch(motion,ivec2(gl_FragCoord.xy),0);
        float speed=length(data.xy);
        vec2 dir=data.xy/max(speed,.0001);
        vec3 wheel=.54+.46*vec3(dir.x,-.5*dir.x+.866*dir.y,-.5*dir.x-.866*dir.y);
        // Depth outlines belong only to the display. Raw stationary RG is zero.
        float edge=clamp(fwidth(data.z)/max(.01,data.z)*12.,0.,1.);
        vec3 base=vec3(.045,.063,.085)+edge*vec3(.10,.14,.16);
        gl_FragColor=vec4(mix(base,wheel,1.-exp(-2.*speed/range)),1.);
      }
    `,
    }),
  )
  function track(source) {
    const mesh = new T.Mesh(source.geometry, material)
    mesh.matrixAutoUpdate = false
    const record = { mesh, seen: false, current: new T.Matrix4(), previous: new T.Matrix4() }
    mesh.onBeforeRender = () => {
      material.uniforms.current.value = record.current
      material.uniforms.previous.value = record.previous
      material.uniformsNeedUpdate = true
    }
    scene.add(mesh)
    proxies.set(source, record)
    return record
  }
  let reset = true
  return {
    reset() {
      reset = true
    },
    draw(source, camera, width, height) {
      if (width !== size.x || height !== size.y) {
        size.set(width, height)
        renderer.setSize(width, height, false)
        target.setSize(width, height)
        reset = true
      }
      // The showroom restores the centered projection after each render.
      view.copy(camera, false)
      vp.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse)
      for (const { mesh } of proxies.values()) mesh.visible = false
      source.traverseVisible((node) => {
        if (!node.isMesh || !node.material.visible) return
        const entry = proxies.get(node) ?? track(node)
        entry.mesh.visible = true
        entry.mesh.matrix.copy(node.matrixWorld)
        entry.previous.copy(entry.current)
        entry.current.multiplyMatrices(vp, node.matrixWorld)
        if (reset || !entry.seen) entry.previous.copy(entry.current)
        entry.seen = true
      })
      for (const entry of proxies.values()) if (!entry.mesh.visible) entry.seen = false
      renderer.setRenderTarget(target)
      renderer.render(scene, view)
      renderer.setRenderTarget(null)
      reset = false
    },
    present(range) {
      display.material.uniforms.range.value = range
      display.render(renderer)
    },
    read(x, y, w = 1, h = 1) {
      const data = new Uint16Array(w * h * 4)
      renderer.readRenderTargetPixels(target, x, size.y - y - h, w, h, data)
      return Float32Array.from(data, T.DataUtils.fromHalfFloat)
    },
    dispose() {
      proxies.clear()
      target.dispose()
      material.dispose()
      display.material.dispose()
      display.dispose()
      renderer.dispose()
    },
  }
}
