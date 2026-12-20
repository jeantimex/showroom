// Share paint and trim tuning across the two Lamborghini exports. Each model supplies its own
// dimensions and material names.
import { finishParts } from '../../showroom/vehicle/finishes.js'
import { vehicle } from '../../showroom/index.js'
import { fitRoadsterTrim, levelRoadster } from './roadster.js'

const finishes = [
  ['Arancio', '#f87906', 0.72, 0.32],
  ['Blu', '#2065b9', 0.79, 0.335],
  ['Verde', '#69bf20', 0.88, 0.36],
  ['Bianco', '#e6e6e8', 0.62, 0.32],
  ['Rosso', '#a60d14', 0.9, 0.37],
  ['Nero', '#15171c', 0.86, 0.34],
]
function tune(root) {
  const seen = new Set()
  root.traverse(({ material: m }) => {
    if (!m || seen.has(m)) return
    seen.add(m)
    if (m.name === 'CUIR') {
      m.color.set(0x231f20)
      m.roughness = 0.64
    }
    if (m.name === 'TIRE32') m.color.set(0x1c1c1c)
    if (m.name === 'caliper') {
      m.color.set(0xd95d09)
      m.roughness = 0.35
    }
    if (m.name === 'headlight_plastic') {
      m.color.set(0x34353a)
      m.roughness = 0.24
    }
    if (!m.isMeshPhysicalMaterial || !m.clearcoat) return
    // Imported roughness/metalness textures encode the original finish.
    m.roughnessMap = m.metalnessMap = null
    if (m.name === 'Carbon_R') m.map = null
  })
  const roles = new Map([
    ['tire', 'rubber'],
    ['pneu.005', 'rubber'],
    ['brake_disk', 'rotor'],
    ['material', 'alloy'],
    ['CRBN_JANTE', 'carbon'],
    ['Carbon_M', 'carbon'],
    ['caliper', 'enamel'],
  ])
  finishParts(root, (name) => roles.get(name))
}
export function aventador(base, hdrUrl) {
  return vehicle({
    hdrUrl,
    bevel: true,
    url: base + 'aventador/scene.gltf',
    aoUrl: base + 'aventador.ao',
    length: 4.94,
    mirrorGlass: 'mirror',
    wheels: [0.916, 1.252, 1.638],
    paint: ['paint'],
    windows: ['glass'],
    glass: ['glass_trans', 'glass_lens'],
    finishes,
    tune,
    lights: { emission_1: [0xf5faff, 2, 10], light_glow_back: [0xff1305, 0.6, 4] },
  })
}
export function centenario(base, hdrUrl) {
  return vehicle({
    hdrUrl,
    bevel: true,
    url: base + 'roadster.glb',
    aoUrl: base + 'roadster.ao',
    length: 4.98,
    mirrorGlass: 'material_31',
    wheels: [0.851, 1.23, 1.47],
    paint: ['Carbon_R', 'Material'],
    windows: ['material_32'],
    glass: ['Glass'],
    finishes: [finishes[1], finishes[0], ...finishes.slice(2)],
    tune(root) {
      fitRoadsterTrim(root)
      levelRoadster(root)
      tune(root)
    },
    lights: { LIGT_BLC: [0xf5faff, 0.64, 8], LIGT_RED: [0xff1808, 0.5, 4] },
  })
}
