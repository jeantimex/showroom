// Share tube profiles across the glass, luminous core and halo so the layers stay aligned around
// corners.
import * as T from 'three'

// Sample each straight run once and spend the remaining vertices on bends.
// TubeGeometry uses the same parameter for each ring and its tangent.
class TubePath extends T.Curve {
  constructor() {
    super()
    this.rings = []
  }
  append(curve, count = 1) {
    if (!this.rings.length) this.rings.push({ curve, t: 0 })
    for (let i = 1; i <= count; i++) this.rings.push({ curve, t: i / count })
  }
  getPointAt(u, target) {
    const { curve, t } = this.rings[Math.round(u * (this.rings.length - 1))]
    return curve.getPoint(t, target)
  }
  getTangentAt(u, target) {
    const { curve, t } = this.rings[Math.round(u * (this.rings.length - 1))]
    return curve.getTangent(t, target)
  }
}

export function neonTube(points) {
  const path = new TubePath()
  const vertices = points.map((p) => new T.Vector3(...p))
  let start = vertices[0]
  for (let i = 1; i < vertices.length - 1; i++) {
    const corner = vertices[i]
    const before = corner.clone().lerp(vertices[i - 1], 0.34 / corner.distanceTo(vertices[i - 1]))
    const after = corner.clone().lerp(vertices[i + 1], 0.34 / corner.distanceTo(vertices[i + 1]))
    path.append(new T.LineCurve3(start, before))
    path.append(new T.QuadraticBezierCurve3(before, corner, after), 8)
    start = after
  }
  path.append(new T.LineCurve3(start, vertices[vertices.length - 1]))
  return path
}

export function neonSurface(layer, night, probe) {
  const glass = layer === 7,
    halo = layer === 8
  const mat = new T.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: glass ? 0.055 : 0.24,
    ior: 1.5,
    transparent: glass || halo,
    depthWrite: !glass && !halo,
    blending: halo ? T.AdditiveBlending : T.NormalBlending,
    color: 0,
    envMapIntensity: glass ? 1.3 : 0,
  })
  mat.customProgramCacheKey = () => 'neon-' + layer
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { night, probe })
    s.vertexShader =
      'varying vec3 tubePoint;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      tubePoint=position;
    `,
      )
    s.fragmentShader =
      'varying vec3 tubePoint;uniform float night,probe;\n' +
      s.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      if(cameraPosition.y>4.1 && tubePoint.y>3.6)discard;
      if(abs(cameraPosition.x)>6.4 && tubePoint.x*cameraPosition.x>42. && tubePoint.y<4.1)discard;
      float facing=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
      vec3 gas=vColor.rgb;
      float power=mix(1.,.68,night);
      #if NEON_LAYER == 6
        outgoingLight=power*(gas*mix(8.,11.,probe)+vec3(1.12)*pow(facing,5.));
      #elif NEON_LAYER == 7
        float fresnel=.04+.96*pow(1.-facing,5.);
        float glint=exp(-180.*pow(abs(facing-.48),2.));
        outgoingLight+=gas*power*(.85+2.2*fresnel)+vec3(glint*.8);
        diffuseColor.a=.19+.66*fresnel+.15*glint;
      #else
        // A short coloured halo hugs the bend. The HDR bloom pass adds wider spill.
        float radial=sqrt(max(0.,1.-facing*facing));
        outgoingLight=gas*power*.85;
        diffuseColor.a=exp(-5.*radial*radial)*(1.-smoothstep(.72,1.,radial))*(1.-probe);
      #endif
      #include <opaque_fragment>
    `,
      )
  }
  mat.defines = { ...mat.defines, NEON_LAYER: layer }
  return mat
}
