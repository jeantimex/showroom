// Only the index buffer changes. Keep the source UVs, custom paint attributes
// and baked occlusion. Weight normals to preserve reflected fixture shapes.
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js'

function unpack({ array, stride, offset, count }, normalize = false) {
  const xyz = new Float32Array(count * 3)
  for (let i = 0, j = offset; i < xyz.length; i += 3, j += stride) {
    const x = array[j],
      y = array[j + 1],
      z = array[j + 2]
    const length = normalize ? Math.sqrt(x * x + y * y + z * z) || 1 : 1
    xyz[i] = x / length
    xyz[i + 1] = y / length
    xyz[i + 2] = z / length
  }
  return xyz
}
async function simplify(data) {
  await MeshoptSimplifier.ready
  if (!MeshoptSimplifier.supported) return self.postMessage(null)
  const buffers = data.map(({ index, position, normal }) => {
    // Aim for a quarter of the triangles. Preserve geometry when the
    // error limit prevents a useful reduction.
    const target = Math.floor(index.length / 12) * 3
    const [reduced] = MeshoptSimplifier.simplifyWithAttributes(
      index,
      unpack(position),
      3,
      unpack(normal, true),
      3,
      [0.02, 0.02, 0.02],
      null,
      target,
      0.00045,
    )
    return reduced.length < index.length * 0.85 ? reduced : null
  })
  self.postMessage(
    buffers,
    buffers.filter(Boolean).map((a) => a.buffer),
  )
}

// An async worker rejection does not fire Worker.onerror in the viewer.
// Always answer so the one-shot worker can be released.
self.onmessage = ({ data }) => {
  simplify(data).catch(() => self.postMessage(null))
}
