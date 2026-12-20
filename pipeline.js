import {FXAAShader} from 'three/addons/shaders/FXAAShader.js'
import * as T from 'three'
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js'

// Resolve the transparent optical layers before tone mapping and display conversion.
export function pipeline(renderer){
  const hdr=renderer.extensions.has('EXT_color_buffer_float')
  const target=new T.WebGLRenderTarget(1,1,{
    type:hdr?T.HalfFloatType:T.UnsignedByteType,
    samples:4,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,
    depthTexture:new T.DepthTexture(1,1,T.UnsignedIntType)
  })
  const size=new T.Vector2()
  const graded=new T.WebGLRenderTarget(1,1,{depthBuffer:false})
  const fxaa=new FullScreenQuad(new T.ShaderMaterial({
    ...FXAAShader,
    // The graded target has only level zero. Avoid implicit gradients in divergent loops.
    fragmentShader:FXAAShader.fragmentShader.replace('texture( tex2D, uv )','textureLod( tex2D, uv, 0.0 )'),
    uniforms:T.UniformsUtils.clone(FXAAShader.uniforms),
    depthTest:false,depthWrite:false
  }))
  fxaa.material.uniforms.tDiffuse.value=graded.texture
  const pass=new FullScreenQuad(new T.ShaderMaterial({
    depthWrite:false,depthTest:false,
    uniforms:{frame:{value:target.texture},depthMap:{value:target.depthTexture},
      size:{value:size},planes:{value:new T.Vector2()},ao:{value:1}},
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`
      varying vec2 v;
      uniform vec2 size,planes;
      uniform float ao;
      uniform sampler2D frame,depthMap;
      float depth(vec2 p){
        float d=texture2D(depthMap,p).r;
        return planes.x*planes.y/mix(planes.y,planes.x,d);
      }
      // Paired samples cancel the first-order slope of flat panels.
      float contact(){
        float center=depth(v);
        float pixel=center*.517/size.y;
        float sum=0.;
        for(int i=0;i<8;i++){
          float a=float(i)*2.4;
          float r=min(.07/pixel,32.)*(.1+.12*float(i));
          vec2 offset=vec2(cos(a),sin(a))*r/size;
          vec2 dz=center-vec2(depth(v+offset),depth(v-offset));
          vec2 slope=dz/sqrt(dz*dz+vec2(r*r*pixel*pixel));
          slope*=1.-smoothstep(vec2(.025),vec2(.17),abs(dz));
          sum+=max(0.,slope.x+slope.y-.07);
        }
        return max(.44,1.-sum*.095);
      }
      vec3 film(vec3 x){
        vec3 toe=.22*pow(x/.22,vec3(1.33));
        vec3 shoulder=1.-.468*exp(-max(x-.532,0.)/.468);
        vec3 linear=mix(toe,x,smoothstep(vec3(0.),vec3(.22),x));
        return mix(linear,shoulder,step(vec3(.532),x));
      }
      void main(){
        vec3 c=texture2D(frame,v).rgb;
        float lum=dot(c,vec3(.2126,.7152,.0722));
        if(ao>.5)c*=mix(contact(),1.,smoothstep(.55,1.6,lum));
        for(int i=1;i<6;i++){
          vec3 blur=textureLod(frame,v,float(i)).rgb;
          c+=max(blur-.85,0.)*.038;
          if(i>=3)c+=max(blur-1.25,0.)*.04;
          // Spread the brightest highlights beyond the headlamp aperture.
          if(i>=4)c+=max(blur-2.,0.)*.08;
        }

        c=mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,1.02);
        float l=max(.0001,dot(c,vec3(.2126,.7152,.0722)));
        c*=pow(l/.18,.039+.021*smoothstep(.004,.18,l));
        c*=1.-.22*smoothstep(.3,.833,length((v-.5)*vec2(1.15,1.)));
        gl_FragColor=vec4(film(max(c,0.)),1.);
        gl_FragColor=sRGBTransferOETF(gl_FragColor);
      }`
  }))
  return (scene,camera,ao)=>{
    renderer.getDrawingBufferSize(size)
    target.setSize(size.x,size.y)
    pass.material.uniforms.planes.value.set(camera.near,camera.far)
    pass.material.uniforms.ao.value=Number(ao)
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    graded.setSize(size.x,size.y)
    renderer.setRenderTarget(graded)
    pass.render(renderer)
    renderer.setRenderTarget(null)
    fxaa.material.uniforms.resolution.value.set(1/size.x,1/size.y)
    fxaa.render(renderer)
  }
}
