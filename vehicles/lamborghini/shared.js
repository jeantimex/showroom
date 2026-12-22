// Share paint and trim tuning across the two Lamborghini exports. Each model supplies its own
// dimensions and material names.
import { finishParts } from '../../showroom/vehicle/finishes.js'

// A sharp coat reads as lacquer. Balance the blue skylight inside it, since
// weakening the whole coat to avoid a pink hood makes the body look moulded.
// `crispLamps` keeps the Underground tubes as thin lines instead of white patches.
export const varnish = { coat: 0.6, coatRoughness: 0.035, neutralSky: 0.85, crispLamps: 1 }

// Strong metalness swallows the pigment. Keep it for the blue and green, whose
// flakes should show, and leave the warm colours, white and black mostly solid.
export const finishes = [
  ['Arancio', '#d9601a', 0.12, 0.36, { specular: '#ffb070', ior: 1.6, ...varnish }],
  ['Blu', '#1f5cab', 0.5, 0.35, varnish],
  ['Verde', '#5c9e24', 0.45, 0.36, varnish],
  ['Bianco', '#f0efea', 0.03, 0.36, varnish],
  ['Rosso', '#b3161a', 0.15, 0.36, { specular: '#ff8a78', ...varnish }],
  // Black shows little but its coat, where full sky correction looks brown.
  ['Nero', '#0b0c0e', 0.2, 0.36, { ...varnish, coat: 0.9, neutralSky: 0.3 }],
]
export function tune(root) {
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
