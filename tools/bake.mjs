// Serialize geometry in viewer traversal order for the Python ray tracer. Changing this order
// invalidates the vertex AO lookup.
import { resolve, dirname } from 'node:path'
// Offline only. Geometry order follows the same GLTFLoader traversal as the viewer.
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Box3, Vector3, Matrix3, Group } from 'three'
globalThis.self = globalThis
globalThis.createImageBitmap = async () => ({ width: 1, height: 1 })
globalThis.ProgressEvent = class {}
const [input, output] = process.argv.slice(2)
let data = readFileSync(input)
if (input.endsWith('.gltf')) {
  const doc = JSON.parse(data)
  for (const buffer of doc.buffers) {
    const bytes = readFileSync(resolve(dirname(input), buffer.uri))
    buffer.uri = 'data:application/octet-stream;base64,' + bytes.toString('base64')
  }
  for (const image of doc.images) image.uri = 'data:image/png;base64,AA=='
  data = Buffer.from(JSON.stringify(doc))
}
let { scene } = await new GLTFLoader()
  .setMeshoptDecoder(MeshoptDecoder)
  .parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '')
const modelY = process.argv.includes('--model-y')
if (modelY) {
  const { refineModelY } = await import('../vehicles/tesla/model-y/panel-normals.js')
  const { vehicle } = await import('../showroom/vehicle/vehicle.js')
  const root = new Group()
  root.rotation.y = Math.PI
  root.add(scene)
  vehicle({
    url: input,
    length: 4.79,
    windows: ['glass_base', 'Material_2125773440'],
    tune: refineModelY,
  }).prepare(root)
  scene = root
}
scene.updateMatrixWorld()
const scale = modelY ? 1 : 5 / new Box3().setFromObject(scene, true).getSize(new Vector3()).z
const positions = [],
  normals = [],
  faces = []
let count = 0
scene.traverse((m) => {
  if (!m.isMesh) return
  // Transform decoded floats, never write world coordinates back into packed Int16 attributes.
  const g = m.geometry
  const normalMatrix = new Matrix3().getNormalMatrix(m.matrixWorld)
  const p = g.attributes.position,
    n = g.attributes.normal
  const v = new Vector3()
  for (let i = 0; i < p.count; i++) {
    positions.push(
      ...v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).multiplyScalar(scale).toArray(),
    )
    normals.push(...v.fromBufferAttribute(n, i).applyNormalMatrix(normalMatrix).toArray())
  }
  if (!m.material.transparent && !/glass|^Window$/i.test(m.material.name)) {
    for (let i = 0; i < (g.index?.count ?? p.count); i++)
      faces.push(count + (g.index ? g.index.getX(i) : i))
  }
  count += p.count
})
console.log(input, count, 'vertices', faces.length / 3, 'triangles')
const bytes = (array) => Buffer.from(array.buffer)
const result = spawnSync(
  process.env.PYTHON || 'python',
  [fileURLToPath(new URL('./bake.py', import.meta.url)), output],
  {
    env: { ...process.env, BAKE_PROFILE: modelY ? 'model-y' : 'default' },
    stdio: ['pipe', 'inherit', 'inherit'],
    input: Buffer.concat([
      bytes(new Uint32Array([count])),
      bytes(new Float32Array(positions)),
      bytes(new Float32Array(normals)),
      bytes(new Uint32Array(faces)),
    ]),
  },
)
if (result.status !== 0) throw result.error ?? Error('Bake failed')
