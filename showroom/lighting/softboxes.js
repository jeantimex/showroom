// Bake independent day, night and neutral environments once per viewer. The temporary lighting
// stage can then be released.
import * as T from 'three'
export function studioMaps(renderer, lowProfile, hdr) {
  // A separate reflection stage keeps the softboxes out of the camera shot.
  const stage = new T.Scene()
  stage.background = new T.Color(0.027, 0.029, 0.034)
  function panel(x, y, z, w, h, level, tint = [0.9, 0.95, 1], edge = 0.1, ramp = 1, hot = 0) {
    const mesh = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.ShaderMaterial({
        side: T.DoubleSide,
        uniforms: {
          hot: { value: hot },
          feather: { value: new T.Vector2(edge * Math.min(h / w, 1), edge * Math.min(w / h, 1)) },
          ramp: { value: ramp },
          radiance: { value: new T.Color(...tint).multiplyScalar(level) },
        },
        vertexShader: `varying vec2 p;
        void main(){p=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `varying vec2 p; uniform vec3 radiance;uniform vec2 feather;uniform float ramp,hot;
        void main(){
          vec2 a=smoothstep(vec2(0.),feather,min(p,1.-p));
          vec2 center=smoothstep(vec2(0.),vec2(.5),min(p,1.-p));
          gl_FragColor=vec4(radiance*a.x*a.y*mix(ramp,1.,smoothstep(0.,1.,p.y))*mix(1.-hot,1.,center.x*center.y),1.);
        }`,
      }),
    )
    mesh.position.set(x, y, z)
    if (y > 4 && Math.abs(x) < 1 && z >= 0) mesh.rotation.x = Math.PI / 2
    else if (Math.abs(x) === 6.4 && z !== 0)
      mesh.lookAt(0.9 * Math.sign(x), 0.3, 0.8 * Math.sign(z))
    else if (Math.abs(x) === 7.6) mesh.lookAt(0, y, 0)
    else if (x === 0) mesh.lookAt(0, y > 0.1 ? -0.2 : y, 0)
    else mesh.lookAt(0, y > 3 ? 0.3 : y < 2 ? -0.1 : 0, z)
    stage.add(mesh)
  }
  // Narrow ceiling strips leave dark separation on a shallow hood.
  if (lowProfile) {
    for (const s of [-1, 1]) {
      panel(0.98 * s, 4.8, 0.3, 1.42, 10, 3.8, [1, 0.985, 0.96], 0.18, 0.14, 0.72)
    }
  } else panel(0, 4.4, 0.3, 4.6, 10.8, 3.6, [1, 0.985, 0.96], 0.05, 1, 0.55)
  panel(0, 8, 0, 24, 30, 0.2, [0.92, 0.95, 1], 0.3)
  for (const s of [-1, 1]) {
    panel(6.4 * s, 1.5, 0, 15, lowProfile ? 0.58 : 0.9, 6.5, undefined, 0.1, 1, 0.3)
    panel(5.6 * s, 3.7, 0, 19, 1.5, 5.85, undefined, 0.05, 0.05, 0.2)
    panel(7.6 * s, -0.02, 0, 19, 1.5, 3.4, undefined, 0.06, 1, 0.25)
    panel(0, 0.7, 10 * s, 7.5, lowProfile ? 0.94 : 1.7, s > 0 ? 3.2 : 2.56, undefined, 0.35)
    for (const z of [-7.1, 7.1]) panel(6.4 * s, 4, z, 6.4, 3.8, 3.2, undefined, 0.035, 0.08, 0.2)
  }
  if (hdr) {
    panel(0, 2.6, -6, 7.5, 0.58, 5.8, undefined, 0.3, 0.15, 0.4)
    panel(0, 5.4, -6, 8.6, 2.6, 5.1, [1, 0.97, 0.92], 0.32, 0.16, 0.7)
    // Black flags break up the side strip. A small kicker catches the shoulder.
    for (const s of [-1, 1]) {
      panel(5 * s, 1.85, -2.4, 0.42, 2.5, 0)
      panel(5 * s, 1.85, -3.1, 0.14, 2.5, 0)
      panel(4 * s, 2.9, 1.2, 6.2, 0.28, 5.2, undefined, 0.24, 0.12, 0.5)
    }
  }
  const dayCards = stage.children.length
  const blue = [0.8, 0.89, 1]
  panel(0, 4.2, 0.3, 0.42, 13, 4.1, blue, 0.14)
  for (const s of [-1, 1]) {
    panel(7.6 * s, 0.5, 0, 19, 0.28, 2.4, blue, 0.14)
    panel(2.9 * s, 2.7, 0.2, 14, 0.17, 5.6, blue, 0.2)
    panel(0, -0.1, 11 * s, 9, 0.6, s > 0 ? 0.8 : 1.1, blue, 0.3)
  }
  const levels = stage.children.map((m) => m.material.uniforms.radiance.value.clone())
  function illuminate(dark) {
    stage.children.forEach((m, i) =>
      m.material.uniforms.radiance.value
        .copy(levels[i])
        .multiplyScalar(i < dayCards ? (dark ? 0.043 : hdr ? 0.62 : 1) : Number(dark)),
    )
  }
  // Reflect the cyclorama and the floor as seen from the probe at y=1.
  const enclosure = new T.Mesh(
    new T.SphereGeometry(40, 48, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      uniforms: { night: { value: 0 }, panorama: { value: hdr } },
      defines: hdr ? { STUDIO_HDR: 1 } : {},
      vertexShader: `varying vec3 dir;
      void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 dir;uniform float night;
      #ifdef STUDIO_HDR
        uniform sampler2D panorama;
      #endif
      void main(){
        vec3 r=normalize(dir);
        float elevation=r.y/max(length(r.xz),.0001);
        float height=1.+42.*elevation;
        float key=.62+.38*dot(normalize(r.xz+1.e-6),vec2(.7833,.6216));
        vec3 wall=vec3(.006,.0065,.008)*mix(1.,.25,night)
          +key*exp(-pow(max(0.,height/2.4),1.35))*mix(vec3(.36,.396,.45),vec3(.015,.027,.06),night);
        vec2 p=abs(r.xz)/max(-r.y,.001);
        float falloff=pow(1.+dot(p*vec2(1.,.6),p*vec2(1.,.6))/36.,-1.3);
        float strip=(1.-smoothstep(5.5,9.5,p.y))/(1.+pow(abs(p.x-2.9)/1.15,2.));
        vec3 ground=vec3(.024,.0245,.026)*mix(1.84*falloff+.135,.12*falloff+.02+1.34*strip,night);
        vec3 env=height<0.?ground:wall;
        #ifdef STUDIO_HDR
          // Keep the dark floor and the night rig. Only bake the panorama into the day probe.
          vec2 uv=vec2(fract(atan(r.z,r.x)*.15915494+.56),asin(clamp(r.y,-1.,1.))*.31830989+.5);
          vec3 light=texture2D(panorama,uv).rgb;
          light*=.85/(1.+dot(light,vec3(.2126,.7152,.0722))*.075);
          env+=light*smoothstep(-.2,.22,r.y)*(1.-night);
        #endif
        gl_FragColor=vec4(env,1.);
      }`,
    }),
  )
  illuminate(false)
  stage.add(enclosure)
  const pmrem = new T.PMREMGenerator(renderer)
  const lights = pmrem.fromScene(stage, 0, 0.1, 50, { size: 512 })
  stage.remove(enclosure)
  illuminate(true)
  enclosure.material.uniforms.night.value = 1
  stage.add(enclosure)
  const evening = pmrem.fromScene(stage, 0, 0.1, 50, { size: 512 })
  const neutral = new T.Scene()
  neutral.background = new T.Color(0.52, 0.52, 0.52)
  const flat = pmrem.fromScene(neutral, 0, 0.1, 50, { size: 64 })
  pmrem.dispose()
  stage.children.forEach((m) => {
    m.geometry.dispose()
    m.material.dispose()
  })

  return { lights, evening, flat }
}
