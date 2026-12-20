import {sampleCount} from './resolve.js'
import {pipeline} from './pipeline.js'
import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js'
import {createIcons,SlidersHorizontal,Rotate3d,Moon,Maximize,CarFront} from 'lucide'
import {studio} from './studio.js'
import {prepare,finishes} from './car.js'

createIcons({icons:{SlidersHorizontal,Rotate3d,Moon,Maximize,CarFront}})
const $=s=>document.querySelector(s)
const renderer=new T.WebGLRenderer({canvas:$('canvas'),antialias:false})
const render=pipeline(renderer)
const scene=new T.Scene(), camera=new T.PerspectiveCamera(29,1,.035,100)
const lighting=studio(renderer,scene)
lighting(false,true,true)
const controls=new OrbitControls(camera,renderer.domElement)
controls.enablePan=false
controls.maxPolarAngle=Math.PI*.492
controls.minPolarAngle=0
controls.minDistance=2.6
controls.maxDistance=20
controls.autoRotateSpeed=1.1
const views=[...document.querySelectorAll('nav button')]
const pressed=(el,on)=>el.setAttribute('aria-pressed',on)
let current=location.hash==='#roof'?4:0, flight, dirty=true, open=false, t=0, car, finish=0
const stopSpin=()=>{controls.autoRotate=false;pressed($('#spin'),false)}
function view(index,instant=false){
  stopSpin()
  current=index
  controls.minDistance=index===3 ? .68 : Math.min(2.6,controls.getDistance())
  $('.title').hidden=index===3 || index===4
  views.forEach((b,i)=>pressed(b,i===index))
  const [angle,height,distance]=[[.78,1.65,7.95],[Math.PI/2,1.25,8.25],[2.39,1.65,8.45],[0,.912,1.16],[Math.PI/2,9.25,.0001]][index]
  const portrait=camera.aspect<1
  const radius=distance*Math.max(1,(index===3?1.72:1.37)/camera.aspect)
  const target=index===3?new T.Vector3(.35,.84,2.15):new T.Vector3(0,portrait?.75:.88,0)
  const pos=new T.Vector3(Math.sin(angle)*radius,height+(radius-distance)*.13,Math.cos(angle)*radius)
  if(index===3)pos.add(new T.Vector3(.35,0,2.15))
  if(index===4){
    // A tiny horizontal offset keeps the up axis defined at the pole.
    target.set(0,.88,0)
    if(portrait){
      target.z=-.42
      pos.set(0,Math.max(open?19:16.9,(open?8.8:6.2)/camera.aspect),target.z-.0001)
    }
    else pos.set(.0001,Math.max(9.25,12.6/camera.aspect),0)
  }
  if(instant){controls.minDistance=index===3 ? .68 : 2.6;camera.position.copy(pos);controls.target.copy(target);flight=null}
  else {
    const a=new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
    const b=new T.Spherical().setFromVector3(pos.sub(target))
    b.theta=a.theta+Math.atan2(Math.sin(b.theta-a.theta),Math.cos(b.theta-a.theta))
    flight={a,b,start:performance.now(),origin:controls.target.clone(),target}
  }
  dirty=true
}
function resize(){
  camera.aspect=innerWidth/innerHeight
  camera.updateProjectionMatrix()
  renderer.setPixelRatio(Math.min(devicePixelRatio,2,Math.sqrt(4200000/(innerWidth*innerHeight))))
  renderer.setSize(innerWidth,innerHeight)
  controls.maxDistance=Math.max(20,15/camera.aspect)
  view(current,true)
}
resize()
window.addEventListener('resize',resize)
window.addEventListener('hashchange',()=>view(location.hash==='#roof'?4:0))
controls.addEventListener('change',()=>dirty=true)
controls.addEventListener('start',()=>{flight=null;stopSpin();views.forEach(b=>pressed(b,false))})
views.forEach((el,i)=>el.onclick=()=>view(i))
function color(i){
  finish=i
  $('#finish').textContent=finishes[i][0]
  Array.from($('#colors').children).forEach((b,j)=>pressed(b,i===j))
  car?.color(i)
  dirty=true
}
finishes.forEach(([name,hex],i)=>{
  const b=document.createElement('button')
  b.title=name
  b.setAttribute('aria-label',name)
  b.style.setProperty('--paint',hex)
  b.onclick=()=>color(i)
  $('#colors').append(b)
})
color(0)
$('#night').onclick=e=>{
  const night=e.currentTarget.getAttribute('aria-pressed')!=='true'
  pressed(e.currentTarget,night)
  updateEffects()
}
function updateEffects(){
  lighting($('#night').getAttribute('aria-pressed')==='true',$('#boxes').checked,$('#mirror').checked)
  car?.optics($('#night').getAttribute('aria-pressed')==='true',$('#lenses').checked,$('#emit').checked)
  car?.effects($('#coat').checked,$('#ao').checked)
  dirty=true
}
$('#effects').onchange=updateEffects
$('#spin').onclick=e=>{
  if(current===3)view(0)
  else flight=null
  controls.autoRotate=!controls.autoRotate
  pressed(e.currentTarget,controls.autoRotate)
  views.forEach(b=>pressed(b,false))
}
$('#doors').onclick=e=>{
  open=!open
  if(camera.aspect<1 && views[4].getAttribute('aria-pressed')==='true')view(4)
  pressed(e.currentTarget,open)
  $('#doors span').textContent=open?'Close doors':'Open doors'
}
$('#full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
let last=0, sample=0
function draw(now){
  requestAnimationFrame(draw)
  const dt=Math.min(.1,(now-last)/1000)
  last=now
  const moving=!!flight
  if(flight){
    const {a,b,start,origin,target}=flight
    const u=T.MathUtils.smoothstep(now-start,0,950)
    const mix=(x,y)=>T.MathUtils.lerp(x,y,u)
    controls.target.lerpVectors(origin,target,u)
    camera.position.setFromSphericalCoords(mix(a.radius,b.radius),mix(a.phi,b.phi),mix(a.theta,b.theta)).add(controls.target)
    if(u===1){
      flight=null
      controls.minDistance=current===3 ? .68 : 2.6
    }
    dirty=true
  }
  controls.update(moving?0:dt)
  if(car && t!==Number(open)){
    t=T.MathUtils.clamp(t+(open?1:-1)*dt*1.4,0,1)
    car.doors(T.MathUtils.smoothstep(t,0,1))
    dirty=true
  }
  if(dirty)sample=0
  if(car && sample<sampleCount){
    render(scene,camera,$('#ao').checked,$('#night').getAttribute('aria-pressed')==='true',sample++)
    dirty=false
  }
}
requestAnimationFrame(draw)
const url=import.meta.env.VITE_CAR_URL || import.meta.env.BASE_URL + 'models/outlander.glb'
new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(url,gltf=>{
  car=prepare(gltf.scene.getObjectByName('Car'))
  scene.add(gltf.scene)
  updateEffects()
  color(finish)
  $('#loading').remove()
},e=>{if(e.total)$('#loading').textContent='Loading Outlander · '+Math.round(100*e.loaded/e.total)+'%'},err=>{
  console.error(err)
  $('#loading').textContent='Model unavailable. Check the asset URL and reload.'
})

// Deterministic camera for the paired screenshot suite. Keep controls out of the frame.
if(new URLSearchParams(location.search).has('capture')){
  document.querySelectorAll('header,footer,.title').forEach(el=>el.style.display='none')
  let frames=0
  function count(){if(car)frames++;requestAnimationFrame(count)}
  count()
  window.__app={
    camera,get frames(){return frames},
    get settled(){return !dirty && sample===sampleCount},
    applyShot({state,camera:pose}){
      flight=null
      stopSpin()
      const preset=['overview','profile','rear','detail','roof'].indexOf(state.id)
      if(preset>=0)view(preset,true)
      else{
        controls.minDistance=.1
        controls.target.fromArray(pose.target)
        camera.position.fromArray(pose.position)
      }
      camera.fov=pose.fov
      camera.updateProjectionMatrix()
      color(finishes.findIndex(([name])=>name==='Red Diamond'))
      pressed($('#night'),state.night)
      updateEffects()
      controls.update()
    }
  }
}
