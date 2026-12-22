import { MathUtils, Quaternion, Vector3 } from 'three'

// Both hinges share a parent, but the exported closed rotations differ.
// Work in showroom axes (+Z forward) and preserve each original rest pose.
export function scissorDoors(root, hinges) {
  const doorNodes = hinges.map((id) => root.getObjectByName(id))
  const local = doorNodes[0].parent.getWorldQuaternion(new Quaternion()).invert()
  const lateral = new Vector3(1, 0, 0).applyQuaternion(local)
  const swing = new Vector3(0, 1, 0).applyQuaternion(local)
  const tilt = new Vector3(0, 0, 1).applyQuaternion(local)
  const positions = doorNodes.map((node) => node.position.clone())
  const scale = doorNodes[0].parent.getWorldScale(new Vector3()).x
  const rest = doorNodes.map((node) => node.quaternion.clone())
  const rotation = new Quaternion()
  function doors(t) {
    // Move the trailing edge clear of the sill before lifting the glass past the roof.
    const clearance = MathUtils.smoothstep(t, 0, 0.46)
    // Roll about the panel's long edge once clear. The final tilt controls
    // the spread of the tips independently of how much paint faces forward.
    const twist = MathUtils.smoothstep(t, 0.18, 1)
    doorNodes.forEach((node, i) => {
      const sign = i ? 1 : -1
      node.position.copy(positions[i]).addScaledVector(lateral, (-sign * 0.04 * clearance) / scale)
      node.quaternion
        .copy(rest[i])
        .premultiply(rotation.setFromAxisAngle(tilt, -sign * MathUtils.degToRad(20) * twist))
        .premultiply(rotation.setFromAxisAngle(swing, sign * MathUtils.degToRad(7) * clearance))
        .premultiply(rotation.setFromAxisAngle(lateral, MathUtils.degToRad(62) * t))
        .premultiply(rotation.setFromAxisAngle(tilt, sign * MathUtils.degToRad(13.5) * t))
    })
  }
  return { doorNodes, doors }
}
