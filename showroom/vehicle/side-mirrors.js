// Infer a reflection plane for each exterior mirror from the supplied glass geometry. Each side
// needs its own reflected camera.
import { CABIN_GLASS_LAYER } from '../core/layers.js'
import * as T from 'three'

// Fit z = ax + by + c to each exterior pane. Both panes may share
// one mesh, while the Chiron uses the same finish on its interior mirror.
function pane(points, mesh) {
  const center = new T.Vector3()
  for (const p of points) center.add(p)
  center.divideScalar(points.length)
  let xx = 0,
    xy = 0,
    yy = 0,
    xz = 0,
    yz = 0
  for (const p of points) {
    const { x, y, z } = p.sub(center)
    xx += x * x
    xy += x * y
    yy += y * y
    xz += x * z
    yz += y * z
  }
  const det = xx * yy - xy * xy
  if (det <= 1e-12) return
  const normal = new T.Vector3((xz * yy - yz * xy) / det, (yz * xx - xz * xy) / det, -1).normalize()
  const right = normal
    .clone()
    .cross(new T.Vector3(0, 1, 0))
    .normalize()
  const up = new T.Vector3().crossVectors(right, normal)
  const span = (axis) => Math.max(...points.map((p) => Math.abs(p.dot(axis)))) * 1.06
  const w = span(right),
    h = span(up)
  const bounds = new T.Sphere(center, Math.hypot(w, h))
  const camera = new T.PerspectiveCamera()
  camera.layers.enable(CABIN_GLASS_LAYER)
  camera.quaternion.setFromRotationMatrix(
    new T.Matrix4().makeBasis(right, up, normal.clone().negate()),
  )
  // Retain the fitted plane in mesh space so a hinged door carries its reflection.
  const basis = new T.Matrix4().makeRotationFromQuaternion(camera.quaternion).setPosition(center)
  const local = mesh.matrixWorld.clone().invert().multiply(basis)
  const previous = mesh.matrixWorld.clone()
  const target = new T.WebGLRenderTarget(384, 256, {
    type: T.HalfFloatType,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const matrix = new T.Matrix4(),
    offset = new T.Vector3()
  function project(eye, frustum) {
    if (!previous.equals(mesh.matrixWorld)) {
      previous.copy(mesh.matrixWorld)
      basis.multiplyMatrices(previous, local)
      center.setFromMatrixPosition(basis)
      right.setFromMatrixColumn(basis, 0)
      up.setFromMatrixColumn(basis, 1)
      normal.setFromMatrixColumn(basis, 2).negate()
      camera.quaternion.setFromRotationMatrix(basis)
    }
    const d = offset.subVectors(eye, center).dot(normal)
    if (d < 0.015 || !frustum.intersectsSphere(bounds)) return false
    // The reflected eye looks through the physical aperture. Put the near
    // plane at the glass so the back of the housing cannot obscure the view.
    camera.position.copy(eye).addScaledVector(normal, -2 * d)
    camera.updateMatrixWorld()
    const x = -offset.dot(right),
      y = -offset.dot(up)
    camera.near = d
    camera.far = d + 100
    camera.projectionMatrix.makePerspective(x - w, x + w, y + h, y - h, d, camera.far)
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    return true
  }
  return { target, camera, matrix, project }
}

export function sideMirrors(root, materialName) {
  if (!materialName) return
  root.updateMatrixWorld(true)
  const meshes = [],
    owners = [],
    points = [[], []]
  root.traverse((mesh) => {
    if (!mesh.isMesh || mesh.material.name !== materialName) return
    const pos = mesh.geometry.attributes.position
    const bounds = new T.Box3().setFromObject(mesh, true)
    // Compact racing mirrors sit inboard of the front wheels. Reject
    // only central panes, including the interior mirror on road cars.
    if (Math.max(bounds.max.x, -bounds.min.x) < 0.5) return
    meshes.push(mesh)
    for (let i = 0; i < pos.count; i++) {
      const p = new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
      const side = Number(p.x > 0)
      owners[side] = mesh
      points[side].push(p)
    }
  })
  if (points.some((side) => side.length < 3)) return
  const panes = points.map((side, i) => pane(side, owners[i]))
  if (panes.some((p) => !p)) {
    for (const side of panes) side?.target.dispose()
    return
  }
  const material = new T.ShaderMaterial({
    name: 'Exterior mirror glass',
    uniforms: {
      left: { value: panes[0].target.texture },
      right: { value: panes[1].target.texture },
      leftVP: { value: panes[0].matrix },
      rightVP: { value: panes[1].matrix },
    },
    vertexShader: `
      uniform mat4 leftVP,rightVP;
      varying vec4 projected;
      varying float sideX;
      void main(){
        vec4 world=modelMatrix*vec4(position,1.);
        sideX=world.x;
        projected=(sideX<0.?leftVP:rightVP)*world;
        gl_Position=projectionMatrix*viewMatrix*world;
      }`,
    fragmentShader: `
      uniform sampler2D left,right;
      varying vec4 projected;
      varying float sideX;
      void main(){
        vec2 uv=projected.xy/projected.w*.5+.5;
        vec3 reflection=sideX<0.?texture2D(left,uv).rgb:texture2D(right,uv).rgb;
        gl_FragColor=vec4(reflection*vec3(.78,.82,.85)+.006,1.);
      }`,
  })
  for (const mesh of meshes) mesh.material = material
  const frustum = new T.Frustum(),
    vp = new T.Matrix4()
  return {
    draw(renderer, scene, eye) {
      eye.updateMatrixWorld()
      frustum.setFromProjectionMatrix(
        vp.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse),
      )
      const previous = renderer.getRenderTarget()
      for (const mesh of meshes) mesh.visible = false
      try {
        for (const side of panes) {
          if (!side.project(eye.position, frustum)) continue
          renderer.setRenderTarget(side.target)
          renderer.render(scene, side.camera)
        }
      } finally {
        renderer.setRenderTarget(previous)
        for (const mesh of meshes) mesh.visible = true
      }
    },
    dispose() {
      for (const side of panes) side.target.dispose()
    },
  }
}
