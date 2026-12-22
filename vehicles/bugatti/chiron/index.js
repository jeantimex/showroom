// Configure the Chiron export. Match the source material names exactly when assigning paint,
// lamps and wheel finishes.
import { DoubleSide } from 'three'
import { finishParts } from '../../../showroom/vehicle/finishes.js'

const roles = new Map([
  ['CSR2_Wheel1A_Tire', 'rubber'],
  ['CSR2_Wheel1A_Rotor', 'rotor'],
  ['CSR2_Wheel1A_Rim', 'alloy'],
  ['CSR2_Calliper_Color', 'enamel'],
  ['CSR2_CarPaint', 'enamel'],
])

function tune(root) {
  finishParts(root, (name) => roles.get(name))
  const seen = new Set()
  root.traverse(({ material: m }) => {
    if (!m?.isMeshStandardMaterial || seen.has(m)) return
    seen.add(m)
    const name = m.name
    if (m.transparent && m.map) {
      m.transparent = false
      m.depthWrite = true
      m.alphaTest = 0.45
      m.side = DoubleSide
    }
    if (name === 'CSR2_Carbon1') {
      m.defines.CARBON_WEAVE = 1
      m.roughnessMap = null
    }
    if (name === 'CSR2_CarPaint' || name === 'CSR2_Calliper_Color') m.color.set(0xff6104)
    if (name === 'CSR2_CarPaint') {
      m.clearcoat = 1
      m.clearcoatRoughness = 0.065
      m.roughness = 0.29
    }
    if (name === 'CSR2_Coloured') {
      m.color.set(0x141416)
      m.roughness = 0.22
      m.metalness = 0.52
      // The source combines glossy trim and the upper window seal. Isolate
      // the seal in centred vehicle coordinates, identically on both sides.
      m.defines.WINDOW_SEAL = 1
      m.onBeforeCompile = (s) => {
        s.vertexShader =
          'varying vec3 trimPoint;\n' +
          s.vertexShader.replace(
            '#include <project_vertex>',
            `
          trimPoint=(modelMatrix*vec4(transformed,1.)).xyz;
          #include <project_vertex>
        `,
          )
        s.fragmentShader =
          'varying vec3 trimPoint;\n' +
          s.fragmentShader
            .replace(
              '#include <roughnessmap_fragment>',
              `
            #include <roughnessmap_fragment>
            float seal=smoothstep(.79,.84,trimPoint.y)*smoothstep(.47,.57,abs(trimPoint.x));
            roughnessFactor=mix(roughnessFactor,.7,seal);
          `,
            )
            .replace(
              '#include <metalnessmap_fragment>',
              `
            #include <metalnessmap_fragment>
            metalnessFactor*=1.-seal;
          `,
            )
            .replace(
              '#include <aomap_fragment>',
              `
            #include <aomap_fragment>
            reflectedLight.indirectSpecular*=1.-.92*seal;
          `,
            )
      }
    }
    if (name === 'headlight' || name === 'Park light') m.emissiveMap = null
    if (name === 'Mirrors') {
      m.color.set(0xeeeeee)
      m.metalness = 1
      m.roughness = 0.04
    }
    if (name === 'CSR2_Base') m.color.set(0x141417)
    if (name.startsWith('CSR2_Grille')) {
      // The radiator sits behind the perforated intake, out of direct light.
      const recessed = name === 'CSR2_Grille2'
      if (recessed) m.color.setScalar(0.09)
      m.metalness = recessed ? 0.84 : 0.42
      m.roughness = recessed ? 0.58 : 0.38
    }
    if (name === 'CSR2_Wheel1A_Rim') m.color.setScalar(2.7)
    if (name === 'CSR2_Wheel1A_Rotor') m.color.setScalar(1.4)
    if (name === 'GlassRed') {
      m.color.set(0x830604)
      m.transparent = true
      m.opacity = 0.35
      m.depthWrite = false
      m.roughness = 0.1
    }
  })
}

export default {
  id: 'bugatti',
  optionalAsset: true,
  order: 20,
  brand: 'Bugatti',
  label: 'Chiron 300+',
  model: 'Chiron',
  trim: 'Super Sport 300+',
  year: '2021',
  artist: 'vasu30122009',
  license: 'CGTrader RF (no AI)',
  licenseUrl: 'https://www.cgtrader.com/pages/terms-and-conditions',
  source: 'https://www.cgtrader.com/free-3d-models/car/sport-car/bugatti-chiron-super-sports-300',
  spec: {
    url: 'bugatti.glb',
    aoUrl: 'bugatti.ao',
    length: 4.73,
    mirrorGlass: 'Mirrors',
    wheels: [0.846, 1.27, 1.418],
    windows: ['Window'],
    windowTransmission: 0.45,
    glass: ['GlassClear'],
    paint: ['CSR2_Carbon1'],
    tune,
    finishes: [
      ['Black Carbon', '#18191b', 0.38, 0.33],
      ['French Blue', '#1262bd', 0.75, 0.32],
      ['Argent', '#b8bec7', 0.84, 0.35],
      ['British Racing Green', '#075239', 0.68, 0.34],
      ['Rouge', '#ad1016', 0.74, 0.34],
      ['Blanc', '#f4f2ed', 0.12, 0.32],
    ],
    projector: 'headlight',
    headlamps: [
      { origin: [0.741, 0.582, 1.919], width: 0.32, power: 0.56, radii: [0.026, 0.018] },
      { origin: [0.829, 0.589, 1.873], width: 0.22, power: 0.44, radii: [0.026, 0.018] },
    ],
    lights: {
      headlight: [0xeff7ff, 5, 9],
      'Park light': [0xf4faff, 2, 5],
      'brake light': [0xff1708, 1, 4],
      'brake park light': [0xff1605, 1.4, 4],
      CSR2_Light: [0xffffff, 0, 0],
    },
  },
}
