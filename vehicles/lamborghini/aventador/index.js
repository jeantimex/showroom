// Keep export-specific dimensions and material names beside the model credits.
import { finishes, tune } from '../shared.js'

export default {
  // Preserve shared URLs. The glTF asset metadata identifies the mesh as Artem P's Gallardo.
  id: 'aventador',
  order: 30,
  brand: 'Lamborghini',
  model: 'Gallardo',
  year: '2010',
  artist: 'Artem P',
  source:
    'https://sketchfab.com/3d-models/lamborghini-gallardo-2010-ff0eb2242d0e42eb8b7034b4db639e56',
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
    defaultFinish: 'Rosso',
    tune,
    lights: { emission_1: [0xf5faff, 2, 10], light_glow_back: [0xff1305, 0.6, 4] },
  },
}
