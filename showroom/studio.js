import {hallFloor} from './hall-floor.js'
import {architecture,halls} from './halls.js'
import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'

export function studio(renderer, scene, footprint, lowProfile=false,hdr=null) {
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
    if(y>4 && Math.abs(x)<1 && z>=0)mesh.rotation.x=Math.PI/2
    else if(Math.abs(x)===6.4 && z!==0)mesh.lookAt(.9*Math.sign(x),.3,.8*Math.sign(z))
    else if(Math.abs(x)===7.6)mesh.lookAt(0,y,0)
    else if(x===0)mesh.lookAt(0,y>.1?-.2:y,0)
    else mesh.lookAt(0,y>3?.3:y<2?-.1:0,z)
    stage.add(mesh)
  }
  // Narrow ceiling strips leave dark separation on a shallow hood.
  if(lowProfile){
    for(const s of [-1,1]){
      panel(.98*s,4.8,.3,1.42,10,3.8,[1,.985,.96],.18,.14,.72)
    }
  }else panel(0,4.4,.3,4.6,10.8,3.6,[1,.985,.96],.05,1,.55)
  panel(0,8,0,24,30,.2,[.92,.95,1],.3)
  for(const s of [-1,1]){
    panel(6.4*s,1.5,0,15,lowProfile ? .58 : .9,6.5,undefined,.1,1,.3)
    panel(5.6*s,3.7,0,19,1.5,5.85,undefined,.05,.05,.2)
    panel(7.6*s,-.02,0,19,1.5,3.4,undefined,.06,1,.25)
    panel(0,.7,10*s,7.5,lowProfile ? .94 : 1.7,s>0?3.2:2.56,undefined,.35)
    for(const z of [-7.1,7.1])panel(6.4*s,4,z,6.4,3.8,3.2,undefined,.035,.08,.2)
  }
  if(hdr){
    panel(0,2.6,-6,7.5,.58,5.8,undefined,.3,.15,.4)
    panel(0,5.4,-6,8.6,2.6,5.1,[1,.97,.92],.32,.16,.7)
    // Black flags break up the side strip. A small kicker catches the shoulder.
    for(const s of [-1,1]){
      panel(5*s,1.85,-2.4,.42,2.5,0)
      panel(5*s,1.85,-3.1,.14,2.5,0)
      panel(4*s,2.9,1.2,6.2,.28,5.2,undefined,.24,.12,.5)
    }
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
      .multiplyScalar(i<dayCards?(dark ? .043 : hdr ? .62 : 1):Number(dark)))
  }
  // Reflect the cyclorama and the floor as seen from the probe at y=1.
  const enclosure=new T.Mesh(new T.SphereGeometry(40,48,24),new T.ShaderMaterial({
    side:T.BackSide,uniforms:{night:{value:0},panorama:{value:hdr}},
    defines:hdr?{STUDIO_HDR:1}:{},
    vertexShader:`varying vec3 dir;
      void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 dir;uniform float night;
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
      }`
  }))
  illuminate(false)
  stage.add(enclosure)
  const pmrem = new T.PMREMGenerator(renderer)
  const lights=pmrem.fromScene(stage,0,.1,50,{size:512})
  stage.remove(enclosure)
  illuminate(true)
  enclosure.material.uniforms.night.value=1
  stage.add(enclosure)
  const evening=pmrem.fromScene(stage,0,.1,50,{size:512})
  const neutral=new T.Scene()
  neutral.background=new T.Color(.52,.52,.52)
  const flat=pmrem.fromScene(neutral,0,.1,50,{size:64})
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
  const lines=new T.Group()
  const lineMaterial=new T.MeshBasicMaterial({color:new T.Color(5.8,6.5,7.5),transparent:true,
    blending:T.AdditiveBlending,depthWrite:false,side:T.FrontSide})
  for(const x of [-2.9,0,2.9]){
    const bar=new T.Mesh(new T.PlaneGeometry(x ? .07 : .1,x ? 15 : 13),lineMaterial)
    bar.rotation.x=Math.PI/2
    bar.position.set(x,x ? 3.7 : 5.55,x ? .2 : .3)
    lines.add(bar)
  }
  scene.add(lines)
  const shader = {...Reflector.ReflectorShader,uniforms:{
    ...Reflector.ReflectorShader.uniforms,
    hall:{value:0},
    carSize:{value:new T.Vector4(...footprint.slice(0,4))},
    rearAxle:{value:footprint[4]??footprint[3]},
    mirrorDepth:{value:null},inverseMirror:{value:new T.Matrix4()},
    dark:{value:0},strength:{value:1}, horizon:{value:new T.Color()}
  }}
  shader.vertexShader='varying vec3 world;\n'+shader.vertexShader.replace('vUv =','world=(modelMatrix*vec4(position,1.)).xyz; vUv =')
  shader.fragmentShader=`
    uniform vec4 carSize;
    uniform float rearAxle;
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
      vec2 st=vUv.xy/vUv.w;
      // The reflected camera clips on the ground. Invert that oblique
      // projection to measure the extra path from the floor to the car.
      float z=texture2D(mirrorDepth,st).x;
      vec4 point=inverseMirror*vec4(vec3(st,z)*2.-1.,1.);
      float travel=length(cameraPosition-world);
      float extra=max(0.,length(point.xyz/max(point.w,1.e-6))-travel);
      float rough=${lowProfile?'.078':'.034'}+.3*pow(1.-shadow,2.);
      float footprint=rough*rough*2.4*extra/(travel+extra)*projectionMatrix[1][1]
        *float(textureSize(tDiffuse,0).y)*.5;
      float level=clamp(log2(max(footprint,${lowProfile?'2.3':'1.'})),0.,6.5);
      vec3 reflection=min(vec3(10.),textureLod(tDiffuse,st,level).rgb);
      reflection*=1.-.4*clamp((extra-.25)/2.15,0.,1.);
      float nv=normalize(cameraPosition-world).y;
      float fresnel=min(.6,.04+.96*pow(1.-nv,5.));
      float bank=pow(1.+dot(p*vec2(1.,.6),p*vec2(1.,.6))/36.,-1.3);
      float strip=(1.-smoothstep(5.5,9.5,p.y))/(1.+pow(abs(p.x-2.9)/1.15,2.));
      float pools=exp(-pow(max(p.y-4.5,0.)*.52,2.)-pow(abs(p.x-.8),2.)) * smoothstep(2.2,4.,world.z);
      float illumination=mix(1.84*bank+.135,.12*bank+.02+1.34*strip+3.1*pools,dark);
      vec3 base=color*illumination*(1.-fresnel);
      ${hdr?`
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
      `:''}
      vec3 floorLight=base*shadow+reflection*fresnel*strength${lowProfile?'*.47':''};
      vec3 edge=vec3(.006,.0065,.008)*mix(1.,.55,dark)+horizon*(.62+.38*dot(normalize(world.xz+1e-5),vec2(.7833,.6216)));
      gl_FragColor=vec4(mix(floorLight,edge,smoothstep(13.,40.,length(p))),1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
  const floor=new Reflector(new T.PlaneGeometry(90,90),{
    textureWidth:1024,textureHeight:768,multisample:0,shader
  })
  const original=floor.material
  const mirror=floor.getRenderTarget()
  mirror.depthTexture=new T.DepthTexture(mirror.width,mirror.height)
  mirror.texture.generateMipmaps=true
  mirror.texture.minFilter=T.LinearMipmapLinearFilter
  original.uniforms.mirrorDepth.value=mirror.depthTexture
  const reflect=floor.onBeforeRender
  floor.onBeforeRender=function(renderer,scene,camera,...args){
    if(original.uniforms.strength.value===0)return
    const width=Math.max(1,Math.floor(renderer.domElement.width*.5))
    const height=Math.max(1,Math.floor(renderer.domElement.height*.5))
    mirror.setSize(width,height)
    reflect.call(this,renderer,scene,camera,...args)
    original.uniforms.inverseMirror.value.copy(this.getReflectionCamera(camera).projectionMatrix).invert()
  }
  floor.rotation.x=-Math.PI/2
  floor.position.y=-.004
  scene.add(floor)
  let hall,space='studio',map,bakedNight
  function clearRoom(){
    if(hall){
      scene.remove(hall.room)
      hall.dispose()
      floor.material.dispose()
      floor.material=original
      map?.dispose()
      hall=map=null
    }
  }
  function bakeRoom(night){
    if(map && bakedNight===night)return
    const env=new T.Scene(),group=hall.room
    env.background=new T.Color(night ? .015:.15,night ? .02:.16,night ? .045:.17)
    // Illuminate the enclosure first, then capture its bounce and fixtures for the car.
    env.environment=night?evening.texture:hall.light
    if(space==='alpine'&&!night)env.environmentRotation.y=-.354*2*Math.PI
    env.environmentIntensity=night ? .82 : ({alpine:1.25,rotunda:1.75,vector:.54})[space]
    env.add(group)
    group.position.y=-1
    hall.probe.value=1
    // A neutral plinth closes the bottom hemisphere of the light probe.
    const ground=new T.Mesh(new T.PlaneGeometry(60,60),new T.MeshBasicMaterial({
      color:night?0x191b25:space==='vector'?0x252834:0x808080
    }))
    ground.rotation.x=-Math.PI/2
    ground.position.y=-1
    env.add(ground)
    const pm=new T.PMREMGenerator(renderer)
    try{
      map?.dispose()
      map=pm.fromScene(env,0,.05,45,{size:256})
      bakedNight=night
    }finally{
      pm.dispose()
      ground.geometry.dispose()
      ground.material.dispose()
      hall.probe.value=0
      group.position.y=0
      scene.add(group)
    }
  }
  function update(night,boxes,mirror){
    lines.visible=!hall && night && boxes
    wall.visible=!hall
    scene.environment=(boxes?(night?evening:lights):flat).texture
    original.uniforms.dark.value=Number(night)
    original.uniforms.strength.value=Number(mirror)
    original.uniforms.horizon.value.setRGB(...(night?[.034,.06,.135]:[.36,.396,.45]))
    wall.material.uniforms.night.value=Number(night)
    original.uniforms.color.value.setRGB(...(night?[.055,.059,.065]:[.024,.0245,.026]))
    scene.environmentIntensity=night ? 2.27 : 1
    if(hall){
      hall.night.value=Number(night)
      if(boxes){
        bakeRoom(night)
        scene.environment=map.texture
        scene.environmentIntensity=({alpine:.93,rotunda:.94,vector:1.68})[space]*(night?1.78:1)
      }
    }
  }
  update.setHall=(id,maps)=>{
    if(space===id)return
    const next=id==='studio'?null:architecture(id,maps)
    clearRoom()
    hall=next
    space=id
    // The thin Alpine mullions and light strips can cover less than a pixel
    // in the half-size mirror. Resolve their coverage before generating mips.
    const samples=id==='alpine'?4:0
    if(mirror.samples!==samples){
      mirror.dispose()
      mirror.samples=samples
    }
    original.uniforms.hall.value=halls.indexOf(id)
    if(hall){
      floor.material=hallFloor(maps.floor,original.uniforms)
      scene.add(hall.room)
    }
  }
  update.dispose=()=>{
    clearRoom()
    for(const target of [lights,evening,flat,mirror])target.dispose()
    scene.environment=null
  }
  return update
}
