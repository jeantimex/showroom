import { Buffer } from 'node:buffer'
import { URL } from 'node:url'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { Box3, Matrix3, Vector3, Color } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { dequantizeNormals } from '../../showroom/vehicle/dequantize.js'
import { finishParts } from '../../showroom/vehicle/finishes.js'
import { fitHeadlights } from '../../vehicles/lamborghini/aventador/headlights.js'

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
// Register the seven optics in metres, as in the web vehicle adapter.
scene.position.sub(center).multiplyScalar(scale)
scene.scale.multiplyScalar(scale)
scene.updateMatrixWorld(true)
for (const id of ['Object_104', 'Object_122']) {
  const mesh = scene.getObjectByName(id)
  mesh.material = mesh.material.clone()
  mesh.material.defines ??= {}
}
fitHeadlights(scene)
const roles = { tyre: 'rubber', wheel_rim: 'gloss', brake_disc: 'rotor', brake_caliper: 'enamel' }
finishParts(scene, (name, mesh) => (mesh.name === 'Object_141' ? 'twill' : roles[name]))
const meshes = []
scene.traverse((m) => {
  if (m.isMesh) meshes.push(m)
})
const stride = 13
const vertices = new Float32Array(ao.length * stride)
const indices = new Uint32Array(meshes.reduce((n, m) => n + m.geometry.index.count, 0))
const lenses = []
const panes = []
const p = new Vector3(),
  n = new Vector3()
let base = 0,
  offset = 0
for (const m of meshes) {
  const { name, color, roughness, metalness } = m.material
  const grille = name === 'grille_mesh' || name === 'trim_black_mesh'
  const paint = name === 'paint_body' || name === 'roof_black'
  const pane = name === 'glass' || name === 'glass_door'
  if (paint || pane || name === 'wheel_rim') dequantizeNormals(m)
  const { position, normal, optic } = m.geometry.attributes
  const rotation = new Matrix3().getNormalMatrix(m.matrixWorld)
  const mirror = name === 'mirror_glass' || name === 'mirror_glass_door'
  const cabin = name.startsWith('interior_') || name === 'steering_wheel_rim' || name === 'screen'
  const overrides = {
    brake_caliper: '#e55309',
    grille_mesh: '#111215',
    lamp_rear_emitter: '#ff1105',
    glass_frit: '#101114',
  }
  const tint = paint
    ? new Color('#d94e1e')
    : mirror
      ? new Color('#101d2a')
      : overrides[name]
        ? new Color(overrides[name])
        : color
  const emission = name === 'lamp_rear_emitter' ? 0.65 : m.name === 'Object_68' ? 0.25 : 0
  // Positive values encode paint density. Negative fractions encode coat
  // roughness. The remaining tags select specialised shading in carPS.
  const finish = paint
    ? 0.72
    : optic
      ? -2
      : grille
        ? -3
        : name === 'tyre'
          ? -4
          : m.material.clearcoat
            ? -m.material.clearcoatRoughness
            : 0
  for (let i = 0; i < position.count; i++) {
    const j = (base + i) * stride
    p.fromBufferAttribute(position, i).applyMatrix4(m.matrixWorld).toArray(vertices, j)
    n.fromBufferAttribute(normal, i)
      .applyMatrix3(rotation)
      .normalize()
      .toArray(vertices, j + 3)
    if (optic) p.fromBufferAttribute(optic, i).toArray(vertices, j + 6)
    else if (m.name === 'Object_68') vertices[j + 6] = 1
    else tint.toArray(vertices, j + 6)
    vertices[j + 9] = ao[base + i] / 255
    // Arancio Argos from vehicles/lamborghini/aventador.
    vertices[j + 10] = paint ? 0.36 : mirror ? 0.06 : grille ? 1 : Math.max(0.09, roughness)
    vertices[j + 11] = emission ? -emission : paint ? 0.08 : mirror ? 0.45 : grille ? 1 : metalness
    vertices[j + 12] = cabin ? -5 : finish
  }
  const lens = name === 'lamp_front_lens' || name === 'lamp_rear_lens'
  for (const index of m.geometry.index.array) {
    if (pane) panes.push(base + index)
    else if (lens) lenses.push(base + index)
    else indices[offset++] = base + index
  }
  base += position.count
}
if (
  base !== ao.length ||
  !vertices.every(Number.isFinite) ||
  offset % 3 ||
  !lenses.length ||
  !panes.length ||
  offset + lenses.length + panes.length !== indices.length
)
  throw Error('Invalid vertex data or AO ordering')
const out = new URL('./out/', import.meta.url)
mkdirSync(out, { recursive: true })
indices.set(lenses, offset)
indices.set(panes, offset + lenses.length)
const header = new Uint32Array([0x344d5653, base, indices.length, lenses.length, panes.length])
writeFileSync(
  new URL('aventador.bin', out),
  Buffer.concat([
    Buffer.from(header.buffer),
    Buffer.from(vertices.buffer),
    Buffer.from(indices.buffer),
  ]),
)
globalThis.console.log(base, 'vertices,', offset / 3, 'triangles')
