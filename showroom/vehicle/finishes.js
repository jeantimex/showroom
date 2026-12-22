// Share physical surface responses across cars. Presets map exporter-specific material names to
// the roles defined here.
import * as T from 'three'

export function physicalBase(src) {
  const mat = new T.MeshPhysicalMaterial()
  if (src.isMeshStandardMaterial) {
    // Standard.copy resets the defines. Keep the physical shader's IOR and
    // specular controls when carrying over the glTF base maps.
    const defines = mat.defines
    T.MeshStandardMaterial.prototype.copy.call(mat, src)
    mat.defines = defines
  } else mat.color.copy(src.color)
  return mat
}

// Select by component in each adapter. The same source material can also
// occur on unrelated panels, so isolate it before tuning and cache by role.
export function finishParts(root, resolve) {
  const cache = new Map()
  root.traverse((mesh) => {
    const src = mesh.material
    if (!mesh.isMesh || !src?.isMeshStandardMaterial) return
    const role = resolve(src.name, mesh)
    if (!role) return
    const key = src.id + '/' + role
    if (!cache.has(key)) {
      const mat = physicalBase(src)
      if (role === 'rubber') {
        mat.metalness = 0
        mat.roughness = 0.78
        mat.specularIntensity = 0.72
        if (mat.map) mat.color.setScalar(1.85)
        else mat.color.set(0x222326)
        mat.defines.TYRE_GRAIN = 1
      } else if (role === 'rotor') {
        mat.color.set(0x989797)
        mat.metalness = 0.89
        mat.roughness = 0.46
        mat.defines.TURNED_ROTOR = 1
      } else if (role === 'alloy' || role === 'machined') {
        const machined = role === 'machined'
        mat.color.set(machined ? 0xa8a9ac : 0x737579)
        mat.metalness = 0.84
        mat.roughness = machined ? 0.32 : 0.265
        mat.clearcoat = 0.54
        mat.clearcoatRoughness = 0.16
      } else if (role === 'carbon') {
        // The weave is in the original colour map, under a dielectric resin.
        mat.metalness = 0.16
        mat.roughness = 0.39
        mat.clearcoat = 0.76
        mat.clearcoatRoughness = 0.16
        mat.specularIntensity = 0.55
      } else if (role === 'gloss') {
        // Pigment under lacquer. The coat carries nearly all of the shape.
        mat.color.set(0x060607)
        mat.metalness = 0
        mat.roughness = 0.4
        mat.clearcoat = 1
        mat.clearcoatRoughness = 0.035
      } else if (role === 'twill') {
        // For exposed carbon without a colour map or usable UVs.
        mat.color.set(0x17181a)
        mat.metalness = 0.35
        mat.roughness = 0.38
        mat.clearcoat = 0.9
        mat.clearcoatRoughness = 0.06
        mat.defines.CARBON_TWILL = 1
      } else if (role === 'enamel') {
        mat.metalness = 0.25
        mat.roughness = 0.34
        mat.clearcoat = 0.67
        mat.clearcoatRoughness = 0.17
      }
      cache.set(key, mat)
    }
    mesh.material = cache.get(key)
    if (role === 'rotor') {
      // Keep the actual disc centre in object space across shared materials.
      const g = mesh.geometry
      if (g.attributes.discOffset) return
      g.computeBoundingBox()
      const center = g.boundingBox.getCenter(new T.Vector3())
      const { position } = g.attributes
      const offsets = new T.BufferAttribute(new Float32Array(position.count * 3), 3)
      for (let i = 0; i < offsets.count; i++) {
        offsets.setXYZ(
          i,
          position.getX(i) - center.x,
          position.getY(i) - center.y,
          position.getZ(i) - center.z,
        )
      }
      g.setAttribute('discOffset', offsets)
    }
  })
}

// Material variations use metres and fade below pixel resolution.
export function finishShader(s, defines) {
  if (!defines.TYRE_GRAIN && !defines.TURNED_ROTOR && !defines.CARBON_TWILL) return
  s.vertexShader =
    `
    varying vec3 partPoint;
    #ifdef TURNED_ROTOR
      attribute vec3 discOffset;
    #endif
  ` +
    s.vertexShader.replace(
      '#include <begin_vertex>',
      `
    #include <begin_vertex>
    #ifdef TURNED_ROTOR
      partPoint=mat3(modelMatrix)*discOffset;
    #else
      partPoint=mat3(modelMatrix)*position;
    #endif
  `,
    )
  s.fragmentShader =
    'varying vec3 partPoint;\n' +
    s.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `
    #include <roughnessmap_fragment>
    #ifdef TURNED_ROTOR
      float r=length(partPoint.yz);
      float band=smoothstep(.075,.125,r);
      float lines=sin(r*1870.)*.5+sin(r*3210.)*.25+sin(r*615.)*.25;
      float resolved=1.-smoothstep(.00045,.0025,fwidth(r));
      float wear=band*(1.-smoothstep(.006,.024,fwidth(r)))*sin(r*155.);
      roughnessFactor+=.018*wear+.045*resolved*lines;
      diffuseColor.rgb*=1.+.05*wear+.19*resolved*lines;
    #elif defined(CARBON_TWILL)
      // Lay a 2x2 twill on the closest body plane, with 2.5 mm tows. Fibres
      // are brightest side-on, so warp and weft trade places as you orbit.
      vec3 facet=abs(inverseTransformDirection(normalize(vNormal),viewMatrix));
      bool top=facet.y>max(facet.x,facet.z);
      bool flank=!top && facet.x>facet.z;
      vec2 sheet=top?partPoint.xz:flank?partPoint.zy:partPoint.xy;
      vec3 across=flank?vec3(0.,0.,1.):vec3(1.,0.,0.);
      vec3 along=top?vec3(0.,0.,1.):vec3(0.,1.,0.);
      vec2 tow=sheet/.0025;
      float warp=step(2.,mod(floor(tow.x)+floor(tow.y),4.));
      vec3 eyeward=inverseTransformDirection(normalize(vViewPosition),viewMatrix);
      float a=dot(across,eyeward),b=dot(along,eyeward);
      float fibre=mix(1.-a*a,1.-b*b,warp);
      vec2 span=fract(tow)-.5;
      float crown=1.-1.6*pow(warp>.5?span.x:span.y,2.);
      float shown=1.-smoothstep(.25,.9,length(fwidth(tow)));
      diffuseColor.rgb*=mix(1.,(.45+.5*warp+.7*fibre*fibre)*crown,shown);
    #else
      float sidewall=abs(inverseTransformDirection(normalize(vNormal),viewMatrix).x);
      vec3 q=fract(floor(partPoint*940.)*vec3(.1031,.103,.0973));
      q+=dot(q,q.yxz+33.33);
      float grain=(fract((q.x+q.y)*q.z)-.5)*(1.-smoothstep(.0006,.003,length(fwidth(partPoint))));
      roughnessFactor=clamp(roughnessFactor+.085-.205*sidewall+.12*grain,.48,.92);
      diffuseColor.rgb*=.9+.16*sidewall+.18*grain;
    #endif
  `,
    )
}
