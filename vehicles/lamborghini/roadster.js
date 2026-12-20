// Correct the Centenario wheel contact and trim geometry in model space before rendering the
// finished car.
import { Matrix4, Vector3 } from 'three'

// The roadster export has ~23 mm of rake between its tyre contact points.
// Rotate the whole car around the rear contact line to keep the suspension intact.
export function levelRoadster(root) {
  root.updateMatrixWorld(true)
  const point = new Vector3(),
    front = new Vector3(0, Infinity, 0),
    rear = front.clone()
  root.traverseVisible((mesh) => {
    if (mesh.material?.name !== 'pneu.005') return
    const { position } = mesh.geometry.attributes
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld)
      const axle = point.z > 0 ? front : rear
      if (point.y < axle.y) axle.copy(point)
    }
  })
  if (!Number.isFinite(front.y + rear.y)) return
  const pitch = Math.atan2(front.y - rear.y, front.z - rear.z)
  const correction = new Matrix4().makeRotationX(pitch)
  correction.setPosition(0, rear.z * Math.sin(pitch) - rear.y * Math.cos(pitch), 0)
  root.applyMatrix4(correction)
  root.updateMatrixWorld(true)
}

// The ends of three interior strips protrude through the negative-X door
// skin on this Centenario export. Keep the outer shell and AO indices intact.
export function fitRoadsterTrim(root) {
  root.updateMatrixWorld(true)
  const point = new Vector3()
  for (const [name, material, limit] of [
    ['Object_45', 'CUIR', -0.915],
    ['Object_33', 'Material.012', -0.935],
    ['Object_41', 'PLAS', -0.935],
  ]) {
    const mesh = root.getObjectByName(name)
    if (mesh?.material?.name !== material) continue
    const { position } = mesh.geometry.attributes
    const inverse = mesh.matrixWorld.clone().invert()
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld)
      if (point.x >= limit || point.z < 0.47 || point.z > 0.65 || point.y < 0.34 || point.y > 0.71)
        continue
      point.x = limit
      point.applyMatrix4(inverse)
      position.setXYZ(i, point.x, point.y, point.z)
    }
    position.needsUpdate = true
    mesh.geometry.computeBoundingBox()
    mesh.geometry.computeBoundingSphere()
  }
}
