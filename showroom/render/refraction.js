// Draw cabin windows against a saved copy of the opaque frame to avoid reading from the active
// render target.
import { CABIN_GLASS_LAYER } from '../core/layers.js'
import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Preserve the opaque scene in linear HDR, packing view depth into alpha.
// Only the cabin panes need a second draw. The floor mirror keeps standard glass.
export function cabinPass(root, target) {
  const panes = new Set()
  root.traverse((mesh) => {
    if (!mesh.isMesh) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    // Mixed groups must stay in the main pass to keep opaque trim in depth.
    if (!materials.every((m) => m.userData?.pane)) return
    for (const m of materials) panes.add(m.userData.pane)
    mesh.layers.set(CABIN_GLASS_LAYER)
  })
  if (!panes.size) return
  const copy = new T.WebGLRenderTarget(1, 1, { type: target.texture.type, depthBuffer: false })
  const planes = new T.Vector2()
  const quad = new FullScreenQuad(
    new T.ShaderMaterial({
      uniforms: {
        frame: { value: target.texture },
        zBuffer: { value: target.depthTexture },
        planes: { value: planes },
      },
      vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `
      varying vec2 v;
      uniform vec2 planes;
      uniform sampler2D frame,zBuffer;
      void main(){
        float z=planes.x*planes.y/mix(planes.y,planes.x,texture2D(zBuffer,v).r);
        gl_FragColor=vec4(texture2D(frame,v).rgb,z);
      }`,
      depthTest: false,
      depthWrite: false,
    }),
  )
  return {
    draw(renderer, scene, camera) {
      copy.setSize(target.width, target.height)
      planes.set(camera.near, camera.far)
      renderer.setRenderTarget(copy)
      quad.render(renderer)
      renderer.setRenderTarget(target)
      const clear = renderer.autoClear,
        mask = camera.layers.mask
      try {
        renderer.autoClear = false
        camera.layers.set(CABIN_GLASS_LAYER)
        for (const pane of panes) {
          pane.behind.value = copy.texture
          pane.focal.value = camera.projectionMatrix.elements[5] * target.height * 0.5
        }
        renderer.render(scene, camera)
      } finally {
        for (const pane of panes) {
          pane.focal.value = 0
          pane.behind.value = null
        }
        renderer.autoClear = clear
        camera.layers.mask = mask
      }
    },
    dispose() {
      quad.material.dispose()
      quad.dispose()
      copy.dispose()
    },
  }
}
