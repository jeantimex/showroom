import { Buffer } from 'node:buffer'
import { URL } from 'node:url'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { Box3, Matrix3, Vector3, Color } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { dequantizeNormals } from '../../showroom/vehicle/dequantize.js'

const models = new URL('../../public/models/', import.meta.url)
const bytes = readFileSync(new URL('aventador-lp700.glb', models))
const ao = readFileSync(new URL('aventador-lp700.ao', models))
const { scene } = await new GLTFLoader()
  .setMeshoptDecoder(MeshoptDecoder)
  .parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '')
const box = new Box3().setFromObject(scene, true)
const center = box.getCenter(new Vector3())
center.y = box.min.y
const scale = 4.78 / box.getSize(new Vector3()).z
scene.updateMatrixWorld(true)
const meshes = []
scene.traverse((m) => {
  if (m.isMesh) meshes.push(m)
})
const stride = 13
const vertices = new Float32Array(ao.length * stride)
const indices = new Uint32Array(meshes.reduce((n, m) => n + m.geometry.index.count, 0))
const p = new Vector3(),
  n = new Vector3()
let base = 0,
  offset = 0
for (const m of meshes) {
  const { name, color, roughness, metalness } = m.material
  const grille = name === 'grille_mesh' || name === 'trim_black_mesh'
  const paint = name === 'paint_body' || name === 'roof_black'
  if (paint || name === 'wheel_rim') dequantizeNormals(m)
  const { position, normal } = m.geometry.attributes
  const rotation = new Matrix3().getNormalMatrix(m.matrixWorld)
  const glass = ['glass', 'glass_door', 'mirror_glass', 'mirror_glass_door'].includes(name)
  const overrides = {
    tyre: '#1b1c1f',
    wheel_rim: '#303238',
    grille_mesh: '#111215',
    lamp_rear_emitter: '#ff1105',
  }
  const tint = paint
    ? new Color('#d94e1e')
    : glass
      ? new Color('#101d2a')
      : overrides[name]
        ? new Color(overrides[name])
        : color
  const emission = name === 'lamp_front_emitter' ? 4 : name === 'lamp_rear_emitter' ? 2 : 0
  for (let i = 0; i < position.count; i++) {
    const j = (base + i) * stride
    p.fromBufferAttribute(position, i)
      .applyMatrix4(m.matrixWorld)
      .sub(center)
      .multiplyScalar(scale)
      .toArray(vertices, j)
    n.fromBufferAttribute(normal, i)
      .applyMatrix3(rotation)
      .normalize()
      .toArray(vertices, j + 3)
    tint.toArray(vertices, j + 6)
    vertices[j + 9] = ao[base + i] / 255
    // Arancio Argos from vehicles/lamborghini/aventador.
    vertices[j + 10] = paint ? 0.36 : glass ? 0.06 : grille ? 1 : Math.max(0.09, roughness)
    vertices[j + 11] = emission ? -emission : paint ? 0.08 : glass ? 0.45 : grille ? 1 : metalness
    vertices[j + 12] = paint ? 0.72 : 0
  }
  // Skip transparent lamp covers so the opaque pass shows the reflectors.
  if (!['lamp_front_lens', 'lamp_rear_lens'].includes(name)) {
    for (const index of m.geometry.index.array) indices[offset++] = base + index
  }
  base += position.count
}
if (base !== ao.length || !vertices.every(Number.isFinite) || offset % 3)
  throw Error('Invalid vertex data or AO ordering')
const out = new URL('./out/', import.meta.url)
mkdirSync(out, { recursive: true })
const header = new Uint32Array([0x324d5653, base, offset])
writeFileSync(
  new URL('aventador.bin', out),
  Buffer.concat([
    Buffer.from(header.buffer),
    Buffer.from(vertices.buffer),
    Buffer.from(indices.buffer, 0, offset * 4),
  ]),
)
globalThis.console.log(base, 'vertices,', offset / 3, 'triangles')
