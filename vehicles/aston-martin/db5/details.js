// Registration and round wing mirrors for the Silver Birch film-inspired DB5.
// Measurements are in showroom metres after the model has been normalized.
import {
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three'

import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { fitSidewalls } from '../../../showroom/vehicle/sidewalls.js'

// The source is an open shell. A stepped floor pan closes the gaps in
// both shadow projections and blocks the far floor through the spokes.
function underbody(root, inverse) {
  const steel = new MeshStandardMaterial({ color: 0x28292a, metalness: 0.56, roughness: 0.58 })
  function mount(geometry, x, y, z) {
    const part = new Mesh(geometry, steel)
    part.position.set(x, y, z)
    part.applyMatrix4(inverse)
    root.add(part)
  }
  // Sweep both ends up behind the valances and clear the tail pipes.
  const pan = new RoundedBoxGeometry(1.14, 0.12, 3.82, 4, 0.055)
  const { position } = pan.attributes
  for (let i = 0; i < position.count; i++) {
    const z = position.getZ(i)
    const rise = Math.max(0, Math.abs(z) - 1.06)
    position.setY(i, position.getY(i) + rise * rise * (z < 0 ? 0.26 : 0.18))
  }
  pan.computeVertexNormals()
  mount(pan, 0, 0.255, 0.005)
  mount(new RoundedBoxGeometry(1.42, 0.1, 1.8, 3, 0.045), 0, 0.267, 0.24)
  const rotor = new CylinderGeometry(0.162, 0.162, 0.035, 64).rotateZ(Math.PI / 2)
  for (const x of [-0.645, 0.645]) for (const z of [1.5, -1.014]) mount(rotor, x, 0.355, z)
}

function registration() {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 210
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#111215'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#e7e5da'
  ctx.font = 'bold 166px Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('BMT 216A', 512, 165, 936)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

export function fitDetails(root) {
  root.updateMatrixWorld(true)
  const inverse = root.matrixWorld.clone().invert()
  underbody(root, inverse)
  fitSidewalls(root, [1.5, 0.356], [-1.014, 0.356], true)
  const plate = root.getObjectByName('db5_plate')
  const { position } = plate.geometry.attributes
  const uv = new Float32BufferAttribute(new Float32Array(position.count * 2), 2)
  const v = new Vector3()
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(plate.matrixWorld)
    uv.setXY(i, 0.5 - v.x / 0.536, 0.5 + (v.y - 0.62) / 0.11)
  }
  plate.geometry.setAttribute('uv', uv)
  const map = registration()
  plate.material.map = map
  plate.material.color.set(0xffffff)
  const frame = new MeshStandardMaterial({ color: 0x17191d, metalness: 0.38, roughness: 0.34 })
  const face = new MeshStandardMaterial({ map, roughness: 0.37, metalness: 0.12 })
  const front = new Mesh(new BoxGeometry(0.52, 0.108, 0.012), [
    frame,
    frame,
    frame,
    frame,
    face,
    frame,
  ])
  front.position.set(0, 0.4, 2.272)
  front.applyMatrix4(inverse)
  root.add(front)

  // The chrome shells and mirror faces shared one mesh. Fit a recessed
  // disk inside each rim for the renderer's planar reflection cameras.
  const mirror = new MeshStandardMaterial({ name: 'db5_mirror' })
  for (const side of [-1, 1]) {
    const disk = new Mesh(new CircleGeometry(0.039, 64), mirror)
    disk.position.set(0.791 * side, 0.95, 0.373)
    disk.quaternion.setFromUnitVectors(
      new Vector3(0, 0, 1),
      new Vector3(-0.18 * side, 0.13, -0.98).normalize(),
    )
    disk.applyMatrix4(inverse)
    root.add(disk)
  }
}
