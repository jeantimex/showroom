// Keep the reflection texture and its depth projection together. Reuse the central sample for
// subsequent jittered hall frames.
import { CABIN_GLASS_LAYER } from '../core/layers.js'
import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'

export function studioFloor(scene, footprint, lowProfile, hdr) {
  const shader = {
    ...Reflector.ReflectorShader,
    uniforms: {
      ...Reflector.ReflectorShader.uniforms,
      hall: { value: 0 },
      doorMask: { value: null },
      opening: { value: 0 },
      carSize: { value: new T.Vector4(...footprint.slice(0, 4)) },
      rearAxle: { value: footprint[4] ?? footprint[3] },
      mirrorDepth: { value: null },
      inverseMirror: { value: new T.Matrix4() },
      dark: { value: 0 },
      strength: { value: 1 },
      horizon: { value: new T.Color() },
    },
  }
  shader.vertexShader =
    'varying vec3 world;\n' +
    shader.vertexShader.replace('vUv =', 'world=(modelMatrix*vec4(position,1.)).xyz; vUv =')
  shader.fragmentShader = `
    uniform vec4 carSize;
    uniform float rearAxle,opening;
    uniform sampler2D doorMask;
    uniform sampler2D tDiffuse,mirrorDepth;
    uniform mat4 inverseMirror,projectionMatrix;
    uniform vec3 color,horizon;uniform float strength,dark;
    varying vec4 vUv;
    varying vec3 world;
    void main(){
      vec2 p=abs(world.xz);
      vec2 wheel=vec2(carSize.z,world.z<0.?rearAxle:carSize.w);
      float tire=length((p-wheel)*vec2(1.,.89));
      float contact=exp(-18.*max(0.,tire-.11));
      float d=length(max(p-carSize.xy,0.));
      float shadow=(1.-.93*exp(-d*d*3.8))*(1.-contact);
      if(opening>0.){
        vec2 uvDoor=world.xz*.125+.5;
        float panel=mix(textureLod(doorMask,uvDoor,3.4).g,textureLod(doorMask,uvDoor,5.).g,.45);
        shadow*=1.-.82*panel*smoothstep(0.,.15,opening);
      }
      vec2 st=vUv.xy/vUv.w;
      // The reflected camera clips on the ground. Invert that oblique
      // projection to measure the extra path from the floor to the car.
      float z=texture2D(mirrorDepth,st).x;
      vec4 point=inverseMirror*vec4(vec3(st,z)*2.-1.,1.);
      float travel=length(cameraPosition-world);
      float extra=max(0.,length(point.xyz/max(point.w,1.e-6))-travel);
      float rough=${lowProfile ? '.078' : '.034'}+.3*pow(1.-shadow,2.);
      float footprint=rough*rough*2.4*extra/(travel+extra)*projectionMatrix[1][1]
        *float(textureSize(tDiffuse,0).y)*.5;
      float level=clamp(log2(max(footprint,${lowProfile ? '2.3' : '1.'})),0.,6.5);
      vec3 reflection=min(vec3(10.),textureLod(tDiffuse,st,level).rgb);
      reflection*=1.-.4*clamp((extra-.25)/2.15,0.,1.);
      float nv=normalize(cameraPosition-world).y;
      float fresnel=min(.6,.04+.96*pow(1.-nv,5.));
      float bank=pow(1.+dot(p*vec2(1.,.6),p*vec2(1.,.6))/36.,-1.3);
      float strip=(1.-smoothstep(5.5,9.5,p.y))/(1.+pow(abs(p.x-2.9)/1.15,2.));
      float pools=exp(-pow(max(p.y-4.5,0.)*.52,2.)-pow(abs(p.x-.8),2.)) * smoothstep(2.2,4.,world.z);
      float illumination=mix(1.84*bank+.135,.12*bank+.02+1.34*strip+3.1*pools,dark);
      vec3 base=color*illumination*(1.-fresnel);
      ${
        hdr
          ? `
      // Smooth the rough reflection across mip texels, with the sharpest contact at the tires.
      vec2 blur=exp2(level)*vec2(.46,.74)/vec2(textureSize(tDiffuse,0));
      vec3 filtered=vec3(0.);
      for(int i=0;i<4;i++){
        vec2 signUV=vec2(i<2?-1.:1.,i%2==0?-1.:1.);
        filtered+=min(vec3(5.),textureLod(tDiffuse,st+signUV*blur,level).rgb);
      }
      reflection=mix(reflection,.25*filtered,.6)*smoothstep(.02,.8,shadow);
      float grain=fract(sin(dot(floor(world.xz*630.),vec2(17.14,9.57)))*4321.);
      base*=1.+.065*(grain-.5);
      `
          : ''
      }
      vec3 floorLight=base*shadow+reflection*fresnel*strength${lowProfile ? '*.47' : ''};
      vec3 edge=vec3(.006,.0065,.008)*mix(1.,.55,dark)+horizon*(.62+.38*dot(normalize(world.xz+1e-5),vec2(.7833,.6216)));
      gl_FragColor=vec4(mix(floorLight,edge,smoothstep(13.,40.,length(p))),1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
  const floor = new Reflector(new T.PlaneGeometry(90, 90), {
    textureWidth: 1024,
    textureHeight: 768,
    multisample: 0,
    shader,
  })
  const original = floor.material
  const mirror = floor.getRenderTarget()
  mirror.depthTexture = new T.DepthTexture(mirror.width, mirror.height)
  mirror.texture.generateMipmaps = true
  mirror.texture.minFilter = T.LinearMipmapLinearFilter
  original.uniforms.mirrorDepth.value = mirror.depthTexture
  const reflect = floor.onBeforeRender
  let reuseMirror = false
  // Odd mip levels can drop alternating rows of narrow lamps. A power-of-two
  // mirror gives every source texel the same weight in the filtered result.
  function mirrorSize(n) {
    if (!original.uniforms.hall.value) return Math.max(1, Math.floor(n * 0.5))
    return Math.min(1024, T.MathUtils.ceilPowerOfTwo(Math.max(1, n * 0.375)))
  }
  floor.onBeforeRender = function (renderer, scene, camera, ...args) {
    if (reuseMirror || original.uniforms.strength.value === 0) return
    const width = mirrorSize(renderer.domElement.width)
    const height = mirrorSize(renderer.domElement.height)
    mirror.setSize(width, height)
    this.getReflectionCamera(camera).layers.enable(CABIN_GLASS_LAYER)
    reflect.call(this, renderer, scene, camera, ...args)
    original.uniforms.inverseMirror.value
      .copy(this.getReflectionCamera(camera).projectionMatrix)
      .invert()
  }
  floor.rotation.x = -Math.PI / 2
  // The vehicle adapters place the tread on y=0. A small overlap avoids a
  // bright seam where the polygonal tread just grazes its reflection.
  floor.position.y = 0.0005
  scene.add(floor)
  return {
    floor,
    original,
    mirror,
    beginSample(index) {
      reuseMirror = original.uniforms.hall.value !== 0 && index > 0
    },
  }
}
