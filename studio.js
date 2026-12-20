import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'

export function studio(renderer, scene) {
  // A separate reflection stage keeps the softboxes out of the camera shot.
  const stage = new T.Scene()
  stage.background = new T.Color(0.027,0.029,0.034)
  function panel(x,y,z,w,h,level,tint=[.9,.95,1],edge=.1,ramp=1,hot=0){
    const mesh = new T.Mesh(new T.PlaneGeometry(w,h),new T.ShaderMaterial({
      side:T.DoubleSide,
      uniforms:{hot:{value:hot},feather:{value:new T.Vector2(edge*Math.min(h/w,1),edge*Math.min(w/h,1))},ramp:{value:ramp},radiance:{value:new T.Color(...tint).multiplyScalar(level)}},
      vertexShader:`varying vec2 p;
        void main(){p=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`varying vec2 p; uniform vec3 radiance;uniform vec2 feather;uniform float ramp,hot;
        void main(){
          vec2 a=smoothstep(vec2(0.),feather,min(p,1.-p));
          vec2 center=smoothstep(vec2(0.),vec2(.5),min(p,1.-p));
          gl_FragColor=vec4(radiance*a.x*a.y*mix(ramp,1.,smoothstep(0.,1.,p.y))*mix(1.-hot,1.,center.x*center.y),1.);
        }`
    }))
    mesh.position.set(x,y,z)
    if(x===0 && y>4)mesh.rotation.x=Math.PI/2
    else if(Math.abs(x)===6.4 && z!==0)mesh.lookAt(.9*Math.sign(x),.3,.8*Math.sign(z))
    else if(Math.abs(x)===7.6)mesh.lookAt(0,y,0)
    else if(x===0)mesh.lookAt(0,y>.1?-.2:y,0)
    else mesh.lookAt(0,y>3?.3:y<2?-.1:0,z)
    stage.add(mesh)
  }
  panel(0,4.4,.3,4.6,10.8,3.6,[1,.985,.96],.05,1,.55)
  panel(0,8,0,24,30,.2,[.92,.95,1],.3)
  for(const s of [-1,1]){
    panel(6.4*s,1.5,0,15,.9,6.5,undefined,.1,1,.3)
    panel(5.6*s,3.7,0,19,1.5,5.85,undefined,.05,.05,.2)
    panel(7.6*s,-.02,0,19,1.5,3.4,undefined,.06,1,.25)
    panel(0,.7,10*s,7.5,1.7,s>0?3.2:2.56,undefined,.35)
    for(const z of [-7.1,7.1])panel(6.4*s,4,z,6.4,3.8,3.2,undefined,.035,.08,.2)
  }
  const dayCards=stage.children.length
  const blue=[.8,.89,1]
  panel(0,4.2,.3,.42,13,4.1,blue,.14)
  for(const s of [-1,1]){
    panel(7.6*s,.5,0,19,.28,2.4,blue,.14)
    panel(2.9*s,2.7,.2,14,.17,5.6,blue,.2)
    panel(0,-.1,11*s,9,.6,s>0?.8:1.1,blue,.3)
  }
  const levels=stage.children.map(m=>m.material.uniforms.radiance.value.clone())
  function illuminate(dark){
    stage.children.forEach((m,i)=>m.material.uniforms.radiance.value.copy(levels[i])
      .multiplyScalar(i<dayCards?(dark?.043:1):Number(dark)))
  }
  illuminate(false)
  const pmrem = new T.PMREMGenerator(renderer)
  const lights=pmrem.fromScene(stage,0,.1,50,{size:512}).texture
  stage.background.setRGB(.008,.011,.016)
  illuminate(true)
  const evening=pmrem.fromScene(stage,0,.1,50,{size:512}).texture
  const neutral=new T.Scene()
  neutral.background=new T.Color(.52,.52,.52)
  const flat=pmrem.fromScene(neutral,0,.1,50,{size:64}).texture
  pmrem.dispose()
  stage.children.forEach(m=>{m.geometry.dispose();m.material.dispose()})

  const wall = new T.Mesh(new T.CylinderGeometry(42,42,80,128,1,true),new T.ShaderMaterial({
    side:T.BackSide,
    uniforms:{night:{value:0}},
    vertexShader:`varying vec3 v;
      void main(){ v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader:`varying vec3 v;uniform float night;
      void main(){
        float glow=exp(-pow(max(0.,v.y/2.4),1.35))*(.62+.38*dot(normalize(v.xz),vec2(.7833,.6216)));
        vec3 c=vec3(.006,.0065,.008)*mix(1.,.55,night)+glow*mix(vec3(.36,.396,.45),vec3(.034,.06,.135),night);
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }))
  scene.add(wall)
  const shader = {...Reflector.ReflectorShader,uniforms:{
    ...Reflector.ReflectorShader.uniforms, dark:{value:0},strength:{value:1}, horizon:{value:new T.Color()}
  }}
  shader.vertexShader='varying vec3 world;\n'+shader.vertexShader.replace('vUv =','world=(modelMatrix*vec4(position,1.)).xyz; vUv =')
  shader.fragmentShader=`
    uniform sampler2D tDiffuse;
    uniform vec3 color,horizon;uniform float strength,dark;
    varying vec4 vUv;
    varying vec3 world;
    void main(){
      vec2 p=abs(world.xz);
      float tire=length((p-vec2(.786,1.353))*vec2(1.,.89));
      float contact=exp(-18.*max(0.,tire-.11));
      float d=length(max(p-vec2(.65,1.76),0.));
      float shadow=(1.-.93*exp(-d*d*3.8))*(1.-contact);
      vec2 st=vUv.xy/vUv.w;
      vec3 reflection=vec3(0.);
      for(int i=0;i<12;i++){
        float a=float(i)*2.4;
        vec2 offset=vec2(cos(a),sin(a))*sqrt(float(i))*.00086;
        reflection+=texture2D(tDiffuse,st+offset).rgb/12.;
      }
      float nv=normalize(cameraPosition-world).y;
      float fresnel=min(.6,.04+.96*pow(1.-nv,5.));
      float bank=pow(1.+dot(p*vec2(1.,.6),p*vec2(1.,.6))/36.,-1.3);
      float strip=(1.-smoothstep(5.5,9.5,p.y))/(1.+pow(abs(p.x-2.9)/1.15,2.));
      float pools=exp(-pow(max(p.y-4.5,0.)*.52,2.)-pow(abs(p.x-.8),2.)) * smoothstep(2.2,4.,world.z);
      float illumination=mix(1.84*bank+.135,.12*bank+.02+1.34*strip+3.1*pools,dark);
      vec3 base=color*illumination*(1.-fresnel);
      vec3 floorLight=base+reflection*fresnel*mix(.92,1.,smoothstep(5.,36.,length(p)))*strength;
      vec3 edge=vec3(.006,.0065,.008)*mix(1.,.55,dark)+horizon*(.62+.38*dot(normalize(world.xz+1e-5),vec2(.7833,.6216)));
      gl_FragColor=vec4(mix(floorLight*shadow,edge,smoothstep(13.,40.,length(p))),1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
  const floor=new Reflector(new T.PlaneGeometry(90,90),{
    textureWidth:1024,textureHeight:768,multisample:0,shader
  })
  floor.rotation.x=-Math.PI/2
  floor.position.y=-.004
  scene.add(floor)
  return (night,boxes,mirror)=>{
    scene.environment=boxes?(night?evening:lights):flat
    floor.material.uniforms.dark.value=Number(night)
    floor.material.uniforms.strength.value=Number(mirror)
    floor.material.uniforms.horizon.value.setRGB(...(night?[.034,.06,.135]:[.36,.396,.45]))
    wall.material.uniforms.night.value=Number(night)
    floor.material.uniforms.color.value.setRGB(...(night?[.053,.059,.075]:[.024,.0245,.026]))
    scene.environmentIntensity=night?2.1:.96

  }
}
