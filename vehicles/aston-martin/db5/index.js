// The original DB5 has one shared surface. The packaged mesh separates
// the body, trim, wire wheels and lenses before the occlusion bake.
import { fitDetails } from './details.js'
import { finishParts } from '../../../showroom/vehicle/finishes.js'

export default {
  id: 'db5',
  order: 50,
  brand: 'Aston Martin',
  model: 'DB5',
  year: '1964',
  label: 'Aston Martin DB5',
  compactLabel: 'DB5',
  artist: 'jpo1703',
  source: 'https://sketchfab.com/3d-models/aston-martin-db5-24de747640094583b0287d1c8adaca4e',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  spec: {
    url: 'db5.glb',
    aoUrl: 'db5.ao',
    length: 4.57,
    mirrorGlass: 'db5_mirror',
    wheels: [0.706, 1.5, 1.014],
    paint: ['body'],
    windows: ['cabin_glass'],
    windowTransmission: 0.24,
    glass: ['lens'],
    finishes: [
      ['Silver Birch', '#bfc2be', 0.83, 0.33],
      ['British Racing Green', '#11352f', 0.69, 0.35],
      ['Midnight Blue', '#192b40', 0.72, 0.34],
      ['Burgundy', '#69232e', 0.68, 0.35],
      ['Old English White', '#e3dfcd', 0.38, 0.38],
      ['Black', '#151618', 0.67, 0.34],
    ],
    defaultFinish: 'Silver Birch',
    lights: { lamp: [0xffe4bd, 0.15, 4], tail: [0xf92311, 0.17, 2.6] },
    tune(root) {
      finishParts(root, (name) => (name === 'tyre' ? 'rubber' : undefined))
    },
  },
  adapt(preset) {
    // Extra detailing comes after the bake so its vertex offsets stay valid.
    const prepare = preset.prepare
    preset.prepare = (root, bake) => {
      const car = prepare(root, bake)
      fitDetails(root)
      return car
    }
  },
}
