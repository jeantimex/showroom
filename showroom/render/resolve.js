// Accumulate subpixel samples only while stationary. Any camera or appearance change restarts the
// sequence at its centre.
import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// A balanced, rotated subpixel pattern. The central sample also serves as
// the responsive frame while the camera or the car is moving.
const offsets = [
  [0, 0],
  [1, 3],
  [-1, -3],
  [3, -1],
  [-3, 1],
  [4, 2],
  [-4, -2],
  [-2, 4],
  [2, -4],
]
export const sampleCount = offsets.length
export function jitter(camera, size, index) {
  const [x, y] = offsets[index]
  const proj = camera.projectionMatrix
  proj.elements[8] = (x * 0.2) / size.x
  proj.elements[9] = (y * 0.2) / size.y
  camera.projectionMatrixInverse.copy(proj).invert()
}

// Average display-linear samples in one buffer. Each change starts a new
// accumulation so moving parts never reuse stale image data.
export function resolve(type) {
  const history = new T.WebGLRenderTarget(1, 1, { type, depthBuffer: false })
  const vertexShader = 'varying vec2 v; void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}'
  const output = new FullScreenQuad(
    new T.ShaderMaterial({
      uniforms: {
        source: { value: history.texture },
        amount: { value: 0 },
        depthMap: { value: null },
        planes: { value: null },
        cinematic: { value: false },
        focus: { value: 1 },
        seed: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
      vertexShader,
      fragmentShader: `
      varying vec2 v;
      uniform sampler2D source;
      uniform float amount;
      uniform sampler2D depthMap;
      uniform vec2 planes;
      uniform bool cinematic;
      uniform float focus,seed;
      float distanceAt(vec2 at){
        return planes.x*planes.y/mix(planes.y,planes.x,textureLod(depthMap,at,0.).r);
      }
      // Blur radius as a fraction of the frame height. The car stays sharp.
      float defocus(float z){
        return .0034*smoothstep(0.,1.,1.-focus/max(z,focus));
      }
      float grainNoise(vec2 p){
        vec3 q=fract(vec3(p.xyx)*.1031+seed);
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      vec3 lens(vec3 sharp,float z){
        float radius=defocus(z);
        vec2 frame=vec2(textureSize(source,0));
        if(radius*frame.y<.6)return sharp;
        vec3 sum=sharp;
        float weight=1.;
        for(int i=1;i<32;i++){
          float turn=float(i)*2.39996;
          vec2 at=v+vec2(cos(turn),sin(turn))*sqrt(float(i)/32.)*radius*vec2(frame.y/frame.x,1.);
          vec3 tap=textureLod(source,at,0.).rgb;
          // Skip sharp foreground so the car does not smear into the room.
          float w=smoothstep(0.,.5,defocus(distanceAt(at))/radius);
          // Lift bright taps to recover the discs that tone mapping flattens.
          w*=1.+3.*pow(max(tap.r,max(tap.g,tap.b)),4.);
          sum+=tap*w;
          weight+=w;
        }
        return sum/weight;
      }
      void main(){
        ivec2 p=ivec2(gl_FragCoord.xy);
        ivec2 edge=textureSize(source,0)-1;
        ivec2 x=ivec2(1,0),y=ivec2(0,1);
        vec3 c=texelFetch(source,p,0).rgb;
        vec3 a=texelFetch(source,min(edge,p+x),0).rgb;
        vec3 b=texelFetch(source,max(ivec2(0),p-x),0).rgb;
        vec3 d=texelFetch(source,min(edge,p+y),0).rgb;
        vec3 e=texelFetch(source,max(ivec2(0),p-y),0).rgb;
        // Limit negative weights by the headroom in all three channels.
        vec3 lo=min(min(a,b),min(d,e)),hi=max(max(a,b),max(d,e));
        vec3 safe=min(min(c,lo)/max(hi,vec3(.0001)),
                      (1.-max(c,hi))/max(1.-lo,vec3(.0001)));
        float w=amount*clamp(min(safe.r,min(safe.g,safe.b))*.25,0.,.1875);
        // Avoid halos on nearby chrome while retaining subtle cabin detail.
        float z=planes.x*planes.y/mix(planes.y,planes.x,texelFetch(depthMap,p,0).r);
        float contrast=dot(hi-lo,vec3(.2126,.7152,.0722));
        w*=1.-.85*(1.-smoothstep(2.,6.,z))*smoothstep(.005,.08,contrast);
        gl_FragColor=vec4(clamp((c-w*(a+b+d+e))/(1.-4.*w),0.,1.),1.);
        if(cinematic)gl_FragColor.rgb=lens(gl_FragColor.rgb,z);
        #include <colorspace_fragment>
        if(cinematic){
          // Grain goes on last. Averaging it with the samples would erase it.
          vec2 frame=vec2(textureSize(source,0));
          vec2 cell=gl_FragCoord.xy*min(1.,1080./frame.y);
          float grain=grainNoise(floor(cell))+grainNoise(floor(cell)+71.)-1.;
          float tone=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));
          gl_FragColor.rgb+=grain*.024*mix(.45,1.,4.*tone*(1.-tone));
        }
      }`,
    }),
  )
  const render = function (renderer, grade, size, index) {
    history.setSize(size.x, size.y)
    // Alpha blending with weight 1/n gives the running mean. The first sample
    // has weight one, so it replaces the previous view without a separate clear.
    grade.material.uniforms.sampleWeight.value = 1 / (index + 1)
    renderer.setRenderTarget(history)
    const clear = renderer.autoClear
    renderer.autoClear = false
    grade.render(renderer)
    renderer.autoClear = clear
    renderer.setRenderTarget(null)
    output.material.uniforms.depthMap.value = grade.material.uniforms.depthMap.value
    output.material.uniforms.planes.value = grade.material.uniforms.planes.value
    output.material.uniforms.cinematic.value = grade.material.uniforms.cinematic.value
    output.material.uniforms.focus.value = grade.material.uniforms.focus.value
    // New grain for each moving frame, then hold it while the still image refines.
    if (index === 0)
      output.material.uniforms.seed.value = (output.material.uniforms.seed.value + 0.618) % 1
    output.material.uniforms.amount.value = index === 0 ? 0.18 : Math.pow(2, -0.9)
    output.render(renderer)
  }
  render.dispose = () => {
    history.dispose()
    output.material.dispose()
    output.dispose()
  }
  return render
}
