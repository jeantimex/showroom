// Keep export-specific dimensions and material names beside the model credits.
import { finishes, tune } from '../shared.js'

export default {
  id: 'aventador',
  order: 30,
  brand: 'Lamborghini',
  model: 'Aventador',
  trim: 'SVJ',
  year: 'Coupé',
  artist: 'SDC Performance',
  source:
    'https://sketchfab.com/3d-models/lamborghini-aventador-svj-sdc-free-784e4656aca649cca55d6b18740a19b2',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  spec: {
    bevel: true,
    url: 'aventador/scene.gltf',
    aoUrl: 'aventador.ao',
    length: 4.94,
    mirrorGlass: 'mirror',
    wheels: [0.916, 1.252, 1.638],
    paint: ['paint'],
    windows: ['glass'],
    glass: ['glass_trans', 'glass_lens'],
    finishes,
    tune,
    lights: { emission_1: [0xf5faff, 2, 10], light_glow_back: [0xff1305, 0.6, 4] },
  },
}
