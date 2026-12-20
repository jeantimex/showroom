// Split shared Tesla materials before generic preparation, then tune individual parts after their
// final materials exist.
import { finishYPart, separateYParts } from './model-y.js'
import { refineModelY } from './panel-normals.js'
import { vehicle } from '../../showroom/vehicle/vehicle.js'
import { finishParts } from '../../showroom/vehicle/finishes.js'

const finishes = [
  ['Quicksilver', '#969da6', 0.84, 0.34],
  ['Ultra Red', '#a50c19', 0.73, 0.33],
  ['Deep Blue', '#123c8a', 0.77, 0.33],
  ['Pearl White Multi-Coat', '#f4f3ee', 0.16, 0.36],
  ['Stealth Grey', '#434951', 0.83, 0.36],
  ['Solid Black', '#121319', 0.48, 0.32],
]

function tune(root) {
  refineModelY(root)
  const roles = new Map([
    ['Rubber_Rough', 'rubber'],
    ['Y_Rim', 'alloy'],
    ['Y_Insert', 'alloy'],
    ['black222', 'alloy'],
    ['Iron_Clean_Distorted', 'rotor'],
  ])
  finishParts(root, (name) => roles.get(name))
  const seen = new Set()
  root.traverse(({ material: m }) => {
    if (!m?.isMeshStandardMaterial || seen.has(m)) return
    seen.add(m)
    if (m.name === 'black_refl') {
      m.roughness = 0.2
      m.metalness = 0.45
    }
    if (m.name === 'black222') m.color.set(0x47494c)
    if (m.name === 'red_plastic') {
      m.color.set(0xb71b12)
      m.roughness = 0.3
    }
  })
}

export function tesla(base, hdrUrl) {
  const file = base + 'model-y'
  const preset = vehicle({
    url: file + '.glb',
    aoUrl: file + '.ao',
    hdrUrl,
    finishes,
    yaw: Math.PI,
    length: 4.79,
    mirrorGlass: 'mirror',
    wheels: [0.82, 1.48, 1.42],
    paint: ['paint'],
    windows: ['glass_base', 'Material_2125773440'],
    windowTransmission: 0.26,
    glass: ['glass_headlight', 'glass_headlight77'],
    lights: {
      front_white_light: [0xf6fbff, 0.68, 2.6],
      back_red_Light: [0xff1204, 1.3, 4],
      Y_Tail: [0xff0802, 1.1, 3],
      Y_Reflector: [0xff0701, 1.35, 3.2],
    },
    tune,
  })
  const prepare = preset.prepare
  preset.prepare = (root, bake) => {
    separateYParts(root)
    const car = prepare(root, bake)
    root.traverse((mesh) => {
      if (mesh.isMesh) finishYPart(mesh)
    })
    return car
  }
  return preset
}
