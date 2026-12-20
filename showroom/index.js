import {hallLibrary} from './hall-materials.js'
import {HDRLoader} from 'three/addons/loaders/HDRLoader.js'
import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js'
import {pipeline} from './pipeline.js'
import {sampleCount} from './resolve.js'
import {halls} from './halls.js'
export {halls}
import {studio} from './studio.js'
import {resources} from './resources.js'
export {vehicle} from './vehicle.js'
export {glazing} from './glazing.js'

export const views=['overview','profile','rear','detail','roof']

export function createShowroom(canvas,{vehicle,initialView='overview',initialHall='studio',hallAssets='/halls/',onHallError,onProgress,onChange}){
  const renderer=new T.WebGLRenderer({canvas,antialias:false})
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(29,1,.035,100)
  const assets=resources()
  const controls=new OrbitControls(camera,canvas)
  controls.enablePan=false
  controls.maxPolarAngle=Math.PI*.492
  controls.autoRotateSpeed=1.1
  const effects={night:false,boxes:true,mirror:true,lenses:true,emit:true,coat:true,ao:true}
  const finishes=vehicle.finishes??[]
  let car,lighting,render,pose,flight,frame,disposed=false
  const library=hallLibrary(hallAssets)
  let hall='studio',request=0
  async function setHall(id){
    if(!halls.includes(id))throw RangeError('Unknown hall '+id)
    const ticket=++request
    if(!lighting){initialHall=id;return}
    let maps
    try{
      maps=await library.get(id)
    }catch(error){
      if(disposed||request!==ticket)return
      if(!onHallError)throw error
      onHallError(error,hall)
      return
    }
    if(disposed||request!==ticket)return
    lighting.setHall(id,maps)
    hall=id
    setEffects({})
    if(active)view(active,true)
    else notify()
  }
  let current=initialView,active=current,open=false,finish=0
  let last=0,t=0,sample=0,frames=0,dirty=true
  function notify(){
    dirty=true
    onChange?.({hall,view:active,spin:controls.autoRotate,open,finish,...effects})
  }
  function stop(){
    controls.autoRotate=false
    flight=null
  }
  controls.addEventListener('change',()=>dirty=true)
  controls.addEventListener('start',()=>{stop();active=null;notify()})

  function view(id,instant=false){
    if(!views.includes(id))throw RangeError('Unknown view '+id)
    stop()
    active=current=id
    if(pose){
      const {pos,target,minDistance}=pose(id,camera.aspect,open)
      const wide=hall!=='studio' && !['roof','detail'].includes(id)
      const fov=wide ? Math.max(44,T.MathUtils.radToDeg(2*Math.atan(.37/camera.aspect))) : 29
      if(wide){
        // Keep portrait cameras inside the architecture and widen the lens.
        const radius=Math.hypot(pos.x,pos.z)
        const framed=T.MathUtils.clamp(9.15/camera.aspect,6.38,7.85)
        target.y=camera.aspect<1 ? 1.24 : target.y+.34
        pos.y=1.32
        pos.x*=framed/radius
        pos.z*=framed/radius
      }
      if(instant){camera.fov=fov;camera.updateProjectionMatrix()}
      controls.minDistance=Math.min(minDistance,controls.getDistance())
      controls.maxDistance=Math.max(20,15/camera.aspect,pos.distanceTo(target)+1)
      if(instant){
        controls.minDistance=minDistance
        camera.position.copy(pos)
        controls.target.copy(target)
        controls.update()
      }else{
        const a=new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
        const b=new T.Spherical().setFromVector3(pos.clone().sub(target))
        b.theta=a.theta+Math.atan2(Math.sin(b.theta-a.theta),Math.cos(b.theta-a.theta))
        flight={a,b,fov,fromFov:camera.fov,start:performance.now(),origin:controls.target.clone(),target,minDistance}
      }
    }
    notify()
  }
  function setCamera({position,target,fov=29}){
    stop()
    active=null
    controls.minDistance=.1
    controls.target.fromArray(target)
    camera.position.fromArray(position)
    camera.fov=fov
    camera.updateProjectionMatrix()
    controls.update()
    notify()
  }
  function setSpin(value){
    if(value && current==='detail')view('overview')
    else flight=null
    controls.autoRotate=Boolean(value)
    active=null
    notify()
  }
  function setDoors(value){
    if(!car?.doors)return
    open=Boolean(value)
    if(camera.aspect<1 && active==='roof')view('roof')
    else notify()
  }
  function setColor(i){
    if(!finishes[i])throw RangeError('Unknown finish '+i)
    finish=i
    car?.color?.(i)
    notify()
  }
  function setEffects(patch){
    Object.assign(effects,patch)
    const {night,boxes,mirror,lenses,emit,coat,ao}=effects
    lighting?.(night,boxes,mirror)
    car?.optics?.(night,lenses,emit)
    car?.effects?.(coat,ao)
    notify()
  }
  function resize(){
    const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight)
    camera.aspect=w/h
    camera.updateProjectionMatrix()
    renderer.setDrawingBufferSize(w,h,Math.min(window.devicePixelRatio,2,Math.sqrt(4200000/(w*h))))
    if(active)view(active,true)
    else dirty=true
  }
  const observer=new ResizeObserver(resize)
  function draw(now){
    frame=requestAnimationFrame(draw)
    frames++
    const dt=Math.min(.1,(now-last)/1000)
    last=now
    const moving=!!flight
    if(flight){
      const {a,b,fov,fromFov,start,origin,target,minDistance}=flight
      const u=T.MathUtils.smoothstep(now-start,0,950)
      const mix=(x,y)=>T.MathUtils.lerp(x,y,u)
      camera.fov=mix(fromFov,fov)
      camera.updateProjectionMatrix()
      controls.target.lerpVectors(origin,target,u)
      camera.position.setFromSphericalCoords(mix(a.radius,b.radius),mix(a.phi,b.phi),mix(a.theta,b.theta)).add(controls.target)
      if(u===1){flight=null;controls.minDistance=minDistance}
      dirty=true
    }
    controls.update(moving?0:dt)
    if(t!==Number(open)){
      t=T.MathUtils.clamp(t+(open?1:-1)*dt*1.4,0,1)
      car.doors(T.MathUtils.smoothstep(t,0,1))
      dirty=true
    }
    if(dirty)sample=0
    if(sample<sampleCount){
      render(scene,camera,effects.ao,effects.night,sample++)
      dirty=false
    }
  }
  function dispose(){
    if(disposed)return
    disposed=true
    cancelAnimationFrame(frame)
    observer.disconnect()
    controls.dispose()
    car?.dispose?.()
    lighting?.dispose()
    library.dispose()
    render?.dispose()
    assets.track(scene)
    assets.dispose()
    scene.clear()
    renderer.dispose()
  }
  async function load(){
    const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const model=vehicle.create?await vehicle.create():(await loader.loadAsync(vehicle.url,e=>{
      if(!disposed && e.total)onProgress?.(e.loaded/e.total)
    })).scene
    assets.track(model)
    if(disposed){assets.dispose();return false}
    const root=new T.Group()
    root.rotation.y=vehicle.yaw??0
    root.add(model)
    scene.add(root)
    let bake
    if(vehicle.aoUrl){
      const response=await fetch(vehicle.aoUrl)
      if(!response.ok)throw Error('Missing vehicle AO data')
      bake=new Uint8Array(await response.arrayBuffer())
      if(disposed)return false
    }
    car=vehicle.prepare(root,bake)
    pose=vehicle.pose??car.pose
    render=pipeline(renderer)
    const hdr=vehicle.hdrUrl?await new HDRLoader().loadAsync(vehicle.hdrUrl):null
    try{
      if(disposed)return false
      lighting=studio(renderer,scene,vehicle.footprint??car.footprint,car.lowProfile,hdr)
    }finally{
      hdr?.dispose()
    }
    await setHall(initialHall)
    if(disposed)return false
    if(finishes.length)setColor(finish)
    resize()
    observer.observe(canvas)
    frame=requestAnimationFrame(draw)
    return true
  }
  const ready=load().catch(error=>{if(disposed)return false;dispose();throw error})
  return {
    ready,view,setHall,setCamera,setColor,setEffects,setSpin,setDoors,dispose,camera,finishes,
    get hall(){return hall},
    get hasDoors(){return Boolean(car?.doors)},
    get frames(){return frames},
    get settled(){return !disposed && !dirty && sample===sampleCount}
  }
}
