// Pair each selectable preset with the credit and license shown in the UI. Keys are stable
// identifiers in shared URLs.
import { tesla } from './tesla/tesla.js'
import { bugatti } from './bugatti.js'
import { aventador, centenario } from './lamborghini/presets.js'
const base = import.meta.env.BASE_URL + 'models/'
const hdrUrl = base + 'studio_small_09_1k.hdr'
export const catalog = {
  'model-y': {
    brand: 'Tesla',
    model: 'Model Y',
    trim: 'Performance',
    year: '2026',
    label: 'Model Y 2026',
    source:
      'https://sketchfab.com/3d-models/2026-tesla-model-y-performance-8a0bc252f9da4015a02a7bd99efd4847',
    artist: 'BloxBloger',
    nonCommercial: true,
    vehicle: tesla(base, hdrUrl),
  },
  bugatti: {
    brand: 'Bugatti',
    label: 'Chiron 300+',
    model: 'Chiron',
    trim: 'Super Sport 300+',
    year: '2021',
    artist: 'vasu30122009',
    license: 'CGTrader RF (no AI)',
    source: 'https://www.cgtrader.com/free-3d-models/car/sport-car/bugatti-chiron-super-sports-300',
    vehicle: bugatti(base, hdrUrl),
  },
  aventador: {
    brand: 'Lamborghini',
    model: 'Aventador',
    trim: 'SVJ',
    year: 'Coupé',
    artist: 'SDC Performance',
    source:
      'https://sketchfab.com/3d-models/lamborghini-aventador-svj-sdc-free-784e4656aca649cca55d6b18740a19b2',
    vehicle: aventador(base, hdrUrl),
  },
  centenario: {
    brand: 'Lamborghini',
    model: 'Centenario',
    trim: 'Roadster',
    year: '',
    artist: 'SDC Performance',
    source:
      'https://sketchfab.com/3d-models/lamborghini-centenario-roadster-sdc-938d3e3642cf4ea895c62c2a4bf6fc08',
    vehicle: centenario(base, hdrUrl),
  },
}
