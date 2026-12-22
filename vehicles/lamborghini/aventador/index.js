import { fitHeadlights } from './headlights.js'
// The SDC model uses the Aurelion meshopt export, with doors closed and
// axles levelled before baking. Rebuild the AO if the vertex order changes.
import { finishes } from '../shared.js'
import { dequantizeNormals } from '../../../showroom/vehicle/dequantize.js'
import { finishParts } from '../../../showroom/vehicle/finishes.js'

import { fitSidewalls } from '../../../showroom/vehicle/sidewalls.js'

const roles = new Map([
  ['tyre', 'rubber'],
  ['wheel_rim', 'gloss'],
  ['brake_disc', 'rotor'],
  ['brake_caliper', 'enamel'],
])
const smooth = new Set(['paint_body', 'wheel_rim'])
// A sharp coat reads as lacquer. Balance the blue skylight inside it, since
// weakening the whole coat to avoid a pink hood makes the body look moulded.
const varnish = { coat: 0.6, coatRoughness: 0.035, neutralSky: 0.85 }
export default {
  id: 'aventador',
  order: 30,
  brand: 'Lamborghini',
  model: 'Aventador',
  trim: 'LP 700-4',
  compactLabel: 'Aventador',
  year: '2011',
  artist: 'SDC Performance',
  source:
    'https://sketchfab.com/3d-models/free-lamborghini-aventador-lp-700-4-df69d51ba10146f79c8c765810ca2132',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  spec: {
    url: 'aventador-lp700.glb',
    aoUrl: 'aventador-lp700.ao',
    length: 4.78,
    wheels: [0.865, 1.262, 1.457],
    mirrorGlass: 'mirror_glass_door',
    flakeDensity: 0.72,
    sideFill: 0.8,
    paint: ['paint_body'],
    windows: ['glass', 'glass_door'],
    glass: ['lamp_front_lens', 'lamp_rear_lens'],
    // Arancio Argos (8B8B) is a pearl finish. Red-orange pigment shows on the
    // sides and a faint warm reflection lifts the panels facing the light. Keep
    // it faint: a strong one splits the nose into two oranges under tubes.
    finishes: [
      ['Arancio Argos', '#d94e1e', 0.08, 0.36, { specular: '#ffa070', ior: 1.6, ...varnish }],
      ...finishes
        .slice(1)
        .map((finish) =>
          finish[0] === 'Rosso'
            ? ['Rosso Mars', '#d41f12', 0.04, 0.33, { specular: '#ff7a60', ...varnish }]
            : finish,
        ),
    ],
    defaultFinish: 'Arancio Argos',
    projector: 'lamp_front_reflector',
    headlamps: [{ origin: [0.719, 0.591, 1.86], width: 0.29, power: 1, radii: [0.038, 0.038] }],
    lights: {
      lamp_front_reflector: [0xe1efff, 5, 8],
      lamp_front_emitter: [0xe3f3ff, 1.05, 2.2],
      lamp_rear_emitter: [0xff1305, 0.65, 4],
      high_brake: [0xff1305, 0.25, 2.8],
    },
    tune(root) {
      fitHeadlights(root)
      // The export blacks out the roof, engine cover surround and one mirror
      // housing. The coupe wears body colour on all three.
      const door = root.getObjectByName('Object_21')
      root.traverse((mesh) => {
        if (mesh.material?.name === 'roof_black') mesh.material = door.material
      })
      root.updateMatrixWorld(true)
      root.traverse((mesh) => {
        const { name, userData } = mesh.material ?? {}
        if (name === 'paint_body') mesh.material.defines.SMOOTH_PANEL = 1
        if (smooth.has(name) || userData?.pane) dequantizeNormals(mesh)
        if (mesh.material?.name === 'brake_caliper') mesh.material.color.set(0xe55309)
      })
      // The export has one black for everything. Lacquer the lips, diffuser
      // and intake blades as exposed carbon, and leave the small trim satin.
      finishParts(root, (name, mesh) => (mesh.name === 'Object_141' ? 'twill' : roles.get(name)))
    },
  },
  adapt(preset) {
    // Separate the centre brake strip before the optics pass registers
    // emitters so it responds to the same lighting switches as the tail lamps.
    const prepare = preset.prepare
    preset.prepare = (root, bake) => {
      const strip = root.getObjectByName('Object_68')
      if (strip?.material?.name === 'lamp_front_emitter') {
        strip.material = strip.material.clone()
        strip.material.name = 'high_brake'
        strip.material.color.set(0x820800)
      }
      const car = prepare(root, bake)
      fitSidewalls(root, [1.262, 0.335], [-1.457, 0.356])
      return car
    }
  },
}
