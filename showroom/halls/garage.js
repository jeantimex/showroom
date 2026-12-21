// Reconstruct the exported garage from cached geometry and baked textures. Apply the runtime
// surface response by part name.
import * as T from 'three'

export function underground(maps) {
  const [{ assets }, wall, floor] = maps.garage
  const room = new T.Group(),
    night = { value: 0 },
    probe = { value: 0 }
  const finishes = {
    steel: [0x636973, 0.68, 0.45],
    paint: [0x792d20, 0.46, 0.34],
    rubber: [0x252628, 0, 0.72],
    cement: [0x9ea7ae, 0, 0.76],
    green: [0x5d826a, 0, 0.61],
    ladder: [0x99abbc, 0.66, 0.32],
  }
  function add(g, mat, tube = false) {
    room.add(new T.Mesh(g, mat))
    mat.onBeforeCompile = (s) => {
      s.uniforms.night = night
      s.uniforms.probe = probe
      s.vertexShader =
        'varying vec3 localPoint;\n' +
        s.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nlocalPoint=position;',
        )
      s.fragmentShader =
        'uniform float night,probe; varying vec3 localPoint;\n' +
        s.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `
          #include <clipping_planes_fragment>
          // Cut away foreground structure when the orbit crosses the ceiling or a pier.
          if(probe<.5 && (cameraPosition.y>2.8 && localPoint.y>2.7 ||
            dot(cameraPosition.xz,localPoint.xz)>3.9*length(cameraPosition.xz)))discard;
        `,
        )
      if (tube) {
        // The phosphor stays white under the night rig. Keep the specular
        // response of the glass separate from the light emitted inside it.
        s.fragmentShader = s.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `
          #include <emissivemap_fragment>
          float facing=abs(dot(normal,normalize(vViewPosition)));
          float core=smoothstep(.05,.95,facing);
          float tubeIntensity=mix(3.2,10.,core);
          // A cool daytime bank gives white paint separation from the warm
          // floor. Use the same chromaticity in the camera and room capture.
          vec3 phosphor=mix(vec3(.94,1.04,1.18),vec3(1.),night);
          totalEmissiveRadiance*=phosphor*mix(tubeIntensity,mix(38.,18.,night),probe);
        `,
        )
      } else
        s.fragmentShader = s.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
          outgoingLight*=mix(vec3(1.),vec3(.19,.29,.5),night);
          #include <opaque_fragment>
        `,
        )
    }
  }
  for (const { name, geometry } of assets) {
    const key = name.replace('garage-', '')
    if (key === 'tube') {
      add(
        geometry,
        new T.MeshPhysicalMaterial({
          name: 'Garage fluorescent glass',
          color: 0xdce1e4,
          emissive: 0xffffff,
          roughness: 0.23,
          ior: 1.51,
          clearcoat: 0.88,
          clearcoatRoughness: 0.11,
          side: T.DoubleSide,
        }),
        true,
      )
      continue
    }
    const [color, metalness, roughness] = finishes[key]
    const stone = key === 'cement' || key === 'green'
    const { map, normalMap, roughnessMap } = stone ? maps.stone : maps.metal
    const mat = new T.MeshStandardMaterial({
      map,
      normalMap,
      roughnessMap,
      color,
      metalness,
      roughness,
      side: T.DoubleSide,
    })
    mat.normalScale.setScalar(0.3)
    add(geometry, mat)
  }
  const owned = []
  function panel(x, z, angle, width, map, color) {
    const g = new T.PlaneGeometry(width, 4.68).rotateY(angle).translate(x, 2.34, z)
    owned.push(g)
    add(g, new T.MeshBasicMaterial({ map, color }))
  }
  panel(-2.52, -8.93, 0, 16.49, wall, 0xffffff)
  for (const x of [-19.01, 13.97]) panel(x, -8.93, 0, 16.49, wall, 0x52565a)
  for (const sign of [-1, 1])
    panel(-2.52 + sign * 16, 9, (-sign * Math.PI) / 2, 36, maps.stone.map, 0x323944)
  panel(-2.52, 27, Math.PI, 32, maps.stone.map, 0x323944)
  return {
    room,
    night,
    probe,
    floor,
    light: maps.light,
    dispose() {
      owned.forEach((g) => g.dispose())
      room.children.forEach((mesh) => mesh.material.dispose())
    },
  }
}
