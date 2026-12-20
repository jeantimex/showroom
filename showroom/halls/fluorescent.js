// Assemble the overhead fixtures. The housings and diffusers need separate material responses
// when reflected in car paint.
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// One luminaire per ceiling bay. Reuse its three material batches along both rails.
export function fluorescentFixtures(room, night, probe) {
  const glass = [],
    metal = [],
    ceramic = []
  const box = (batch, x, y, z, w, h, d, angle = 0) => {
    batch.push(new T.BoxGeometry(w, h, d).rotateZ(angle).translate(x, y, z))
  }
  const cylinder = (batch, x, z, r, length) => {
    batch.push(new T.CylinderGeometry(r, r, length, 24).rotateX(Math.PI / 2).translate(x, 0, z))
  }
  box(metal, 0, 0.099, 0, 0.24, 0.036, 2.46)
  box(metal, 0, 0.069, 0, 0.035, 0.026, 2.36)
  for (const side of [-1, 1]) {
    const x = side * 0.094
    // Folded reflector, rolled edge and suspension rods.
    box(metal, side * 0.144, 0.054, 0, 0.091, 0.006, 2.46, -side * 0.72)
    box(metal, side * 0.178, 0.021, 0, 0.009, 0.012, 2.46)
    box(metal, 0, 0.47, side * 0.91, 0.014, 0.713, 0.014)
    cylinder(glass, x, 0, 0.025, 2.296)
    for (const end of [-1, 1]) {
      cylinder(metal, x, end * 1.165, 0.026, 0.036)
      cylinder(metal, x, end * 1.151, 0.0275, 0.005)
      cylinder(ceramic, x, end * 1.202, 0.032, 0.04)
      box(ceramic, x, 0.037, end * 1.202, 0.064, 0.087, 0.04)
    }
  }
  function install(parts, finish, lighting) {
    const geometry = mergeGeometries(parts)
    parts.forEach((g) => g.dispose())
    const mat = new T.MeshPhysicalMaterial(finish)
    mat.customProgramCacheKey = () => lighting
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { night, probe })
      s.vertexShader =
        'varying vec3 fixture;\n' +
        s.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        fixture=position;
      `,
        )
      s.fragmentShader =
        'varying vec3 fixture;uniform float night,probe;\n' +
        s.fragmentShader
          .replace(
            '#include <clipping_planes_fragment>',
            `
          #include <clipping_planes_fragment>
          if(cameraPosition.y>4.1)discard;
        `,
          )
          .replace(
            '#include <emissivemap_fragment>',
            `
          #include <emissivemap_fragment>
          vec3 lamp=vec3(.97,.99,1.)*mix(1.,.82,night);
          ${lighting}
        `,
          )
    }
    const mesh = new T.InstancedMesh(geometry, mat, 24)
    let i = 0
    for (const x of [-2.1, 2.1])
      for (let bay = -6; bay < 6; bay++) {
        mesh.setMatrixAt(i++, new T.Matrix4().makeTranslation(x, 4.46, (bay + 0.5) * 2.55))
      }
    room.add(mesh)
  }
  install(
    glass,
    { color: 0xbfc5cc, roughness: 0.23, ior: 1.51, clearcoat: 0.84, clearcoatRoughness: 0.12 },
    `
    // The phosphor fades into each ferrule. Leave the clear coat specular intact.
    float endFade=1.-smoothstep(1.06,1.15,abs(fixture.z));
    float facing=abs(dot(normal,normalize(vViewPosition)));
    totalEmissiveRadiance=lamp*mix(.19,1.,endFade)*(1.8+5.6*facing)*mix(1.,1.85,probe);
  `,
  )
  install(
    metal,
    { color: 0xb6bec7, roughness: 0.28, metalness: 0.88 },
    `
    // Local bounce from the two tubes on the inside of the folded aluminium.
    float dx=abs(fixture.x)-.094;
    float facingDown=max(0.,-inverseTransformDirection(normal,viewMatrix).y);
    float spill=exp(-180.*dx*dx)*facingDown*step(fixture.y,.09);
    totalEmissiveRadiance=lamp*spill*mix(.48,1.6,probe);
  `,
  )
  install(
    ceramic,
    { color: 0xd8d8d1, roughness: 0.46 },
    `
    totalEmissiveRadiance=lamp*.12;
  `,
  )
}
