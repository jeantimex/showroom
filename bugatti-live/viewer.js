import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { createWetFloor } from './floor.js';
import { createCarMirrors } from './mirrors.js';
import { createDisplay } from './display.js';
import { finishMaterials } from './materials.js';

const stage = document.querySelector('#stage');
const status = document.querySelector('#loading');
const view = document.querySelector('#view');
const reset = document.querySelector('#reset');
const full = document.querySelector('#full');
const cinema = document.querySelector('#cinema');
const asset = name => import.meta.env.BASE_URL + 'assets/' + name;
const vec = a => new T.Vector3(...a);
const shots = {
  hero: [[-10.1618,.47409,3.02308],[2.67,.8917,-13.6],70],
  front: [[3.67,.76,-2],[3.67,.92,-13],64],
  quarter: [[10.15,2.6,-5.4],[3.67,.83,-13.35],49],
  side: [[-9.4,1.12,-13.65],[3.67,.92,-13.65],54],
  rear: [[-3,1.5,-22],[3.67,.84,-14],47],
  top: [[-1.7,4,-7.9],[3.67,.74,-13.45],37]
};
const cabinShots = {
  driver: [[4.23,1.43,-13.78],[4.20,1.12,-12.32],18],
  passenger: [[2.99,1.42,-13.77],[4.05,1.00,-12.78],19],
  console: [[3.95,1.43,-13.53],[3.67,.80,-12.98],23],
  seats: [[3.62,1.37,-12.86],[3.98,1.03,-14.12],17]
};

async function start() {
  const renderer = new T.WebGLRenderer({canvas:stage, antialias:false, powerPreference:'high-performance'});
  renderer.toneMapping = T.NoToneMapping;
  renderer.info.autoReset=false;
  const scene = new T.Scene();
  scene.background = new T.Color(0x090c10);
  const camera = new T.PerspectiveCamera(25,1,.045,140);
  const controls = new OrbitControls(camera,stage);
  controls.enableDamping=false;
  controls.enablePan=false;
  controls.rotateSpeed=.65;
  controls.zoomSpeed=.8;
  controls.minDistance=4.25;
  controls.maxDistance=24;
  let lens=70,dirty=true,settingView=false;
  let cinematic=false;
  let inCabin=false;
  const windowOpacities=new Map();
  let display;
  const gl=renderer.getContext();
  const maxBufferSize=Math.min(renderer.capabilities.maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  function resize(){
    const w=stage.clientWidth,h=stage.clientHeight;
    const ratio=Math.min(devicePixelRatio,maxBufferSize/Math.max(w,h));
    renderer.setDrawingBufferSize(w,h,ratio);
    const size=renderer.getDrawingBufferSize(new T.Vector2());
    display?.resize(size.x,size.y);
    camera.aspect=w/h;
    const framing=camera.aspect<.8?1.22:1;
    camera.fov=T.MathUtils.radToDeg(2*Math.atan(18/lens/Math.min(camera.aspect*framing,16/9)));
    if(inCabin) camera.fov=Math.min(camera.fov,82);
    camera.updateProjectionMatrix();
    dirty=true;
  }
  function setShot(name){
    settingView=true;
    const [eye,focus,mm]=cabinShots[name] ?? shots[name];
    inCabin=Object.hasOwn(cabinShots,name);
    lens=mm; controls.minPolarAngle=0; controls.maxPolarAngle=Math.PI;
    controls.minDistance=inCabin ? .25 : 4.25;
    controls.maxDistance=inCabin ? 1.5 : 24;
    controls.rotateSpeed=inCabin ? .34 : .65;
    camera.near=inCabin ? .015 : .045;
    for(const [material,opacity] of windowOpacities) material.opacity=inCabin ? .12 : opacity;
    if(inCabin) {
      // The virtual orbit radius drives optical zoom; its center is the seat.
      controls.target.copy(vec(eye));
      camera.position.subVectors(vec(eye),vec(focus)).normalize().add(controls.target);
    } else {
      camera.position.copy(vec(eye)); controls.target.copy(vec(focus));
    }
    const hint=inCabin?'拖动环视车内 · 滚动变焦':'拖动环绕 · 滚动缩放';
    document.querySelector('.gesture').textContent=hint;
    stage.setAttribute('aria-label','Bugatti Chiron 实时三维展厅，'+hint);
    controls.update(); resize(); view.value=name;
    settingView=false;
  }
  controls.addEventListener('change',()=>{ dirty=true; if(!settingView&&!inCabin) view.value='custom'; });
  stage.addEventListener('keydown',event=>{
    if(event.key==='Home'){event.preventDefault();setShot('hero');return;}
    const offset=new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    switch(event.key) {
      case 'ArrowLeft': offset.theta-=.08; break;
      case 'ArrowRight': offset.theta+=.08; break;
      case 'ArrowUp': offset.phi-=.045; break;
      case 'ArrowDown': offset.phi+=.045; break;
      case '+': case '=': offset.radius*=.9; break;
      case '-': offset.radius/=.9; break;
      default: return;
    }
    event.preventDefault();
    offset.phi=T.MathUtils.clamp(offset.phi,controls.minPolarAngle,controls.maxPolarAngle);
    camera.position.setFromSpherical(offset).add(controls.target);
    controls.update();
  });
  setShot('hero');
  window.addEventListener('resize',resize);
  document.addEventListener('fullscreenchange',()=>{full.title=full.ariaLabel=document.fullscreenElement?'退出全屏':'全屏';resize();});
  full.onclick=async()=>{try{if(document.fullscreenElement) await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{full.hidden=true;}};
  if(!document.fullscreenEnabled) full.hidden=true;

  const [gltf,probe,screen] = await Promise.all([
    new GLTFLoader().loadAsync(asset('scene.glb')),
    new RGBELoader().loadAsync(asset('garage-probe.hdr')),
    createDisplay(renderer,asset('filmic-high-contrast.rgba'))
  ]);
  display=screen;
  probe.mapping=T.EquirectangularReflectionMapping;
  scene.environment=probe;
  scene.environmentRotation.y=Math.PI/2;
  scene.add(gltf.scene);
  RectAreaLightUniformsLib.init();
  // Blender area emitters do not survive a standard glTF export.
  function area(x,y,z, target, width,height,intensity,color){
    const light=new T.RectAreaLight(color,intensity,width,height);
    light.position.set(x,y,z); light.lookAt(vec(target));scene.add(light);
  }
  area(3.736,2.605,-7.618,[3.736,2.105,-8.484],1,1,22,0xffffff);
  area(-6.116,6.478,18.652,[-6.116,5.478,18.652],1.922,.32,52,0xcdeaff);
  const key = new T.PointLight(0xffffff, 24);
  key.position.set(4.64548,2.84236,-12.86824);
  scene.add(key);
  // Local glow on the amber wall fixture. Depth testing keeps it behind the car.
  const haloCanvas=document.createElement('canvas');
  haloCanvas.width=haloCanvas.height=64;
  const ctx=haloCanvas.getContext('2d');
  const gradient=ctx.createRadialGradient(32,32,0,32,32,32);
  gradient.addColorStop(0,'rgba(255,190,97,0.63)');
  gradient.addColorStop(.25,'rgba(255,152,54,0.25)');
  gradient.addColorStop(1,'rgba(255,120,35,0)');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64);
  const halo=new T.Sprite(new T.SpriteMaterial({
    map:new T.CanvasTexture(haloCanvas), transparent:true, depthWrite:false,
    blending:T.AdditiveBlending
  }));
  halo.position.set(6.92,3.06,-26.50);
  halo.scale.setScalar(1.7);
  scene.add(halo);
  const floor=await finishMaterials(gltf.scene,asset);
  gltf.scene.traverse(object=>{
    if(object.material?.name==='Window') windowOpacities.set(object.material,object.material.opacity);
  });
  const mirrorFloor=floor ? {mesh:floor,base:floor.material} : null;
  const wet=floor?createWetFloor(floor):null;
  const updateMirrors=createCarMirrors(gltf.scene);
  resize();
  status.textContent='正在准备实时材质…';
  await renderer.compileAsync(scene,camera);
  const renderCamera = camera.clone();
  const ray = new T.Vector3();
  const roomMin = new T.Vector3(-23.1,.1,-26.5);
  const roomMax = new T.Vector3(23.1,4.15,26.5);
  function draw(){
    const radius=camera.position.distanceTo(controls.target);
    controls.minPolarAngle=inCabin ? .12 : Math.acos(T.MathUtils.clamp((4.05-controls.target.y)/radius,-1,1));
    controls.maxPolarAngle=inCabin?Math.PI-.12:Math.acos(T.MathUtils.clamp((.15-controls.target.y)/radius,-1,1));
    controls.update();
    if(!dirty)return;
    dirty=false;
    // Keep the eye inside the garage on the far side of a wide orbit.
    // Preserve the user's zoom radius so it returns as the wall recedes.
    renderCamera.copy(camera,false);
    if(inCabin) {
      renderCamera.position.copy(controls.target);
      renderCamera.zoom=1/controls.getDistance();
      renderCamera.updateProjectionMatrix();
    } else {
      ray.subVectors(camera.position,controls.target).normalize();
      let distance=controls.getDistance();
      for(const axis of ['x','y','z']) {
        if(Math.abs(ray[axis])<1e-6)continue;
        const wall=ray[axis]>0?roomMax[axis]:roomMin[axis];
        distance=Math.min(distance,(wall-controls.target[axis])/ray[axis]);
      }
      renderCamera.position.copy(controls.target).addScaledVector(ray,distance);
    }
    renderCamera.updateMatrixWorld();
    renderer.info.reset();
    updateMirrors(renderer,scene,renderCamera,mirrorFloor);
    wet?.update(renderer,scene,renderCamera);
    display.draw(scene,renderCamera,inCabin ? 1.8 : 1,cinematic);
  }
  view.onchange=()=>{if(cabinShots[view.value] || shots[view.value]) setShot(view.value);};
  reset.onclick=()=>setShot('hero');
  cinema.onclick=()=>{
    cinematic=!cinematic;
    cinema.setAttribute('aria-checked',String(cinematic));
    dirty=true;
  };
  cinema.disabled=false;
  view.disabled=reset.disabled=false;
  renderer.setAnimationLoop(draw);
  draw();
  status.hidden=true;
}
start().catch(err=>{console.error(err);status.hidden=false;status.textContent='展厅加载失败 · '+err.message;});
