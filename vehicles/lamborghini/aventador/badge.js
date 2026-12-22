// The export has a blank shield on the nose. Its artist also made the Centenario, so
// reuse the bull from that model (SDC Performance, CC BY 4.0).
import * as T from 'three'

export async function fitBadge(root) {
  const mesh = root.getObjectByName('Object_71')
  if (mesh?.material?.name !== 'badge_dark') return
  let map
  try {
    map = await new T.TextureLoader().loadAsync(new URL('./badge.jpg', import.meta.url).href)
  } catch {
    // Keep the plain shield when the picture cannot be loaded.
    return
  }
  map.colorSpace = T.SRGBColorSpace
  map.flipY = false
  map.anisotropy = 8

  // Lay the picture flat on the sloping shield. The top edge sits higher and farther
  // back than the tip, and the shield in the picture is inset and upside down.
  // Measure in car space, where X runs across the nose, because the part is stored turned.
  mesh.updateWorldMatrix(true, false)
  const { position } = mesh.geometry.attributes
  const points = Array.from({ length: position.count }, (_, i) =>
    new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld),
  )
  const box = new T.Box3().setFromPoints(points)
  const size = box.getSize(new T.Vector3())
  const up = new T.Vector3(0, size.y, -size.z).normalize()
  const heights = points.map((point) => point.dot(up))
  const low = Math.min(...heights)
  const high = Math.max(...heights)
  const uv = new Float32Array(position.count * 2)
  points.forEach(({ x }, i) => {
    uv[2 * i] = T.MathUtils.lerp(0.24, 0.765, (x - box.min.x) / size.x)
    uv[2 * i + 1] = T.MathUtils.lerp(0.075, 0.915, (heights[i] - low) / (high - low))
  })
  mesh.geometry.setAttribute('uv', new T.BufferAttribute(uv, 2))

  // The steering wheel shares this material and has its own coordinates.
  mesh.material = mesh.material.clone()
  mesh.material.name = 'badge_bull'
  mesh.material.map = map
  mesh.material.color.set(0xffffff)
  mesh.material.metalness = 0.35
  mesh.material.roughness = 0.38
}
