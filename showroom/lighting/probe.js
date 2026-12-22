// Capture the room at vehicle height. Restore the visible room even if the GPU fails to create
// the filtered environment.
import * as T from 'three'
import { floorAlbedo, garageFloorGain } from './hall-floor.js'
export function captureRoom({
  renderer,
  scene,
  hall,
  space,
  night,
  sunny,
  evening,
  footprint,
  size,
}) {
  const env = new T.Scene(),
    group = hall.room
  env.background = new T.Color(night ? 0.015 : 0.15, night ? 0.02 : 0.16, night ? 0.045 : 0.17)
  // Illuminate the enclosure first, then capture its bounce and fixtures for the car.
  env.environment = night ? evening.texture : hall.light
  if (space === 'alpine' && !night) env.environmentRotation.y = -0.354 * 2 * Math.PI
  env.environmentIntensity = night
    ? 0.82
    : { alpine: 1.25, rotunda: 1.75, vector: 0.54, garage: 0.65 }[space]
  env.add(group)
  group.position.y = -1
  hall.probe.value = 1
  // Capture the floor under the car as well as the room. The body blocks
  // incident light near the tyres, so low panels reflect less fill than
  // surfaces facing the ceiling. All finishes share this same probe.
  const ground = new T.Mesh(
    new T.PlaneGeometry(60, 60),
    new T.ShaderMaterial({
      uniforms: {
        garageFloor: { value: hall.floor },
        footprint: { value: footprint },
        floorBounce: {
          value: floorAlbedo[space].clone().multiplyScalar(night ? 0.085 : sunny ? 0.42 : 0.24),
        },
      },
      vertexShader: `
        varying vec2 floorPoint;
        void main(){
          floorPoint=position.xy;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 floorPoint;
        uniform vec4 footprint;
        uniform vec3 floorBounce;
        ${hall.floor ? 'uniform sampler2D garageFloor;' + garageFloorGain : ''}
        void main(){
          vec2 outside=max(abs(floorPoint)-footprint.xy,0.);
          float visibility=.12+.88*smoothstep(0.,1.35,length(outside));
          vec3 bounce=floorBounce;
          ${
            hall.floor
              ? `
            vec3 baked=texture2D(garageFloor,floorPoint/16.484+.5).rgb;
            bounce=baked*garageFloorGain(length(floorPoint),${night ? '1.' : '0.'});
          `
              : ''
          }
          gl_FragColor=vec4(bounce*visibility,1.);
        }`,
    }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -1
  env.add(ground)
  const pm = new T.PMREMGenerator(renderer)
  try {
    // Curved glass magnifies the ceiling. Small faces turn its light strips
    // into visible steps, while each doubling costs four times the memory.
    return pm.fromScene(env, 0, 0.05, 45, { size })
  } finally {
    pm.dispose()
    ground.geometry.dispose()
    ground.material.dispose()
    hall.probe.value = 0
    group.position.y = 0
    scene.add(group)
  }
}
