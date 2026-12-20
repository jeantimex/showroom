// Project the car onto the floor in world space so contact shadows stay anchored while the camera
// orbits.
import * as T from 'three'

// Red stores the entire silhouette, green only the moving panels. Cache
// the static body once and draw the doors over it as their hinges move.
export function projectCar(renderer, root, doors = [], sun = new T.Vector2()) {
  const camera = new T.Camera()
  const stage = new T.Scene()
  stage.background = new T.Color(0)
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    depthTest: false,
    depthWrite: false,
    uniforms: { slope: { value: sun }, moving: { value: 0 } },
    vertexShader: `
      uniform vec2 slope;
      void main(){
        vec3 p=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=vec4((p.xz-p.y*slope)*.25,0.,1.);
      }`,
    fragmentShader: 'uniform float moving;void main(){gl_FragColor=vec4(1.,moving,0.,1.);}',
  })
  const moving = new Set()
  for (const hinge of doors) hinge.traverse((node) => moving.add(node))
  const panels = []
  root.updateWorldMatrix(true, true)
  root.traverseVisible((node) => {
    if (!node.isMesh || node.material.transparent || node.material.visible === false) return
    const mesh = new T.Mesh(node.geometry, material)
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.matrix.copy(node.matrixWorld)
    if (moving.has(node)) panels.push([node, mesh])
    else stage.add(mesh)
  })
  const mask = new T.WebGLRenderTarget(512, 512, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const body = panels.length ? new T.WebGLRenderTarget(512, 512, { depthBuffer: false }) : null
  function draw(target) {
    const previous = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(target)
      renderer.render(stage, camera)
    } finally {
      renderer.setRenderTarget(previous)
    }
  }
  draw(body ?? mask)
  stage.clear()
  if (body) {
    stage.background = body.texture
    material.uniforms.moving.value = 1
    for (const [, mesh] of panels) stage.add(mesh)
  }
  function refresh() {
    if (!body) return
    for (const hinge of doors) hinge.updateWorldMatrix(true, true)
    for (const [node, mesh] of panels) mesh.matrix.copy(node.matrixWorld)
    draw(mask)
  }
  return {
    texture: mask.texture,
    refresh,
    dispose() {
      material.dispose()
      body?.dispose()
      mask.dispose()
    },
  }
}
