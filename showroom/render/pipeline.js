// Keep scene lighting linear through the glass and postprocessing passes. Apply the film curve
// before accumulating display samples.
import { CABIN_GLASS_LAYER } from '../core/layers.js'
import { cabinPass } from './refraction.js'
import { bloomPass, occlusionPass } from './effects.js'
import { jitter, resolve } from './resolve.js'
import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Linear camera gains include exposure and white balance. Keep them fixed
// across finishes and camera angles. Uncalibrated views use unity gain.
const neutral = new T.Vector3(1, 1, 1)
const cameraGains = {
  rotunda: { day: new T.Vector3(0.89, 1.01, 1.13) },
}

// Resolve the transparent optical layers before tone mapping and display conversion.
export function pipeline(renderer, root) {
  const hdr = renderer.extensions.has('EXT_color_buffer_float')
  const target = new T.WebGLRenderTarget(1, 1, {
    type: hdr ? T.HalfFloatType : T.UnsignedByteType,
    samples: 4,
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
  })
  const cabin = hdr && cabinPass(root, target)
  const bloom = bloomPass(target.texture.type)
  const gtao = occlusionPass(target.depthTexture)
  const size = new T.Vector2()
  const finish = resolve(target.texture.type)
  const pass = new FullScreenQuad(
    new T.ShaderMaterial({
      depthWrite: false,
      depthTest: false,
      transparent: true,
      blending: T.NormalBlending,
      uniforms: {
        sampleWeight: { value: 1 },
        cameraGain: { value: neutral },
        glow: { value: bloom.texture },
        occlusion: { value: gtao.texture },
        night: { value: 0 },
        frame: { value: target.texture },
        depthMap: { value: target.depthTexture },
        size: { value: size },
        planes: { value: new T.Vector2() },
        ao: { value: 1 },
        cinematic: { value: false },
        focus: { value: 1 },
      },
      vertexShader: `varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `
      varying vec2 v;
      uniform vec2 size,planes;
      uniform vec3 cameraGain;
      uniform bool cinematic;
      uniform float ao,night,sampleWeight; uniform sampler2D glow,occlusion;
      uniform sampler2D frame,depthMap;
      float depth(vec2 p){
        float d=texture2D(depthMap,p).r;
        return planes.x*planes.y/mix(planes.y,planes.x,d);
      }
      float contact(){
        float z=depth(v);
        float sum=0.,weight=0.;
        for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
          vec2 at=v+vec2(i,j)*2.6/size;
          float w=1./(1.+abs(depth(at)-z)*45.);
          sum+=texture2D(occlusion,at).r*w;
          weight+=w;
        }
        return sum/weight;
      }
      vec3 film(vec3 x){
        // Retain tyre and carbon detail in the toe of the film curve.
        vec3 toe=.22*pow(x/.22,vec3(1.23));
        vec3 shoulder=1.-.468*exp(-max(x-.532,0.)/.468);
        vec3 linear=mix(toe,x,smoothstep(vec3(0.),vec3(.22),x));
        return mix(linear,shoulder,step(vec3(.532),x));
      }
      vec3 print(vec3 x){
        // Grade in square-root space: a soft S-curve, cooler shadows and
        // warmer highlights. Keep it mild so the paint stays recognisable.
        vec3 s=sqrt(x);
        s=mix(s,s*s*(3.-2.*s),.32);
        float tone=dot(s,vec3(.2126,.7152,.0722));
        s=mix(vec3(tone),s,.94);
        s*=mix(vec3(.96,1.005,1.045),vec3(1.025,1.,.96),smoothstep(.12,.7,tone));
        return min(s*s,1.);
      }
      void main(){
        vec4 surface=texture2D(frame,v);
        vec3 c=surface.rgb;
        float lum=dot(c,vec3(.2126,.7152,.0722));
        if(ao>.5){
          float visibility=smoothstep(.25,.86,surface.a)*(1.-smoothstep(11.,17.,depth(v)));
          float weight=visibility*(1.-smoothstep(.4,1.3,lum));
          if(weight>0.)c*=mix(1.,contact(),weight);
        }
        vec3 halo=texture2D(glow,v).rgb;
        c+=halo*.16;
        // Bright light scatters back through film, mostly in the red layer.
        if(cinematic)c+=halo*vec3(.2,.08,.035);
        c*=cameraGain;
        c*=mix(vec3(1.),vec3(.94,.98,1.08),night*(1.-smoothstep(0.,.3,lum)));
        c=mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,1.02);
        float l=max(.0001,dot(c,vec3(.2126,.7152,.0722)));
        c*=pow(l/.18,mix(.039+.021*smoothstep(.004,.18,l),.05+.05*smoothstep(.004,.18,l),night));
        c*=1.-mix(.22,.34,night)*smoothstep(.3,.833,length((v-.5)*vec2(1.15,1.)));
        c=film(max(c,0.));
        if(cinematic)c=print(c)*(1.-.2*smoothstep(.35,.95,length((v-.5)*vec2(1.5,1.1))));
        gl_FragColor=vec4(c,sampleWeight);
      }`,
    }),
  )
  const render = (scene, camera, ao, night, index, refraction, hall, cinematic) => {
    renderer.getDrawingBufferSize(size)
    jitter(camera, size, index)
    target.setSize(size.x, size.y)
    pass.material.uniforms.planes.value.set(camera.near, camera.far)
    pass.material.uniforms.ao.value = Number(ao)
    pass.material.uniforms.cinematic.value = cinematic
    // Cars sit at the origin. Hold focus to just past the far bumper.
    pass.material.uniforms.focus.value = camera.position.length() + 2.6
    renderer.setRenderTarget(target)
    // Refraction needs the scene behind the windows as its input. Drawing the
    // panes here as well would tint that background twice.
    if (cabin) {
      if (refraction) camera.layers.disable(CABIN_GLASS_LAYER)
      else camera.layers.enable(CABIN_GLASS_LAYER)
    }
    renderer.render(scene, camera)
    if (cabin && refraction) cabin.draw(renderer, scene, camera)
    if (ao) gtao.render(renderer, camera, size)
    // Rows of fluorescents fill the frame at low angles in Underground.
    // Keep their local halo without spreading light across the whole room.
    bloom.render(renderer, target, night, hall === 'garage' ? 2 : undefined)
    pass.material.uniforms.night.value = Number(night)
    pass.material.uniforms.cameraGain.value =
      cameraGains[hall]?.[night ? 'night' : 'day'] ?? neutral
    // Restore the centred projection before other consumers read the camera.
    jitter(camera, size, 0)
    finish(renderer, pass, size, index)
  }
  render.dispose = () => {
    if (cabin) cabin.dispose()
    target.dispose()
    pass.material.dispose()
    pass.dispose()
    finish.dispose()
    gtao.dispose()
    bloom.dispose()
  }
  return render
}
