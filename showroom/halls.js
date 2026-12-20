import {neonTube,neonSurface} from './neon.js'
import {projectUV,surface} from './hall-materials.js'
import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

export const halls=['studio','alpine','rotunda','vector']
const tau=2*Math.PI
const {sin,cos}=Math
const stone=0,wood=1,metal=2,light=3,glass=4,wall=5
// Merge architectural elements once. The same surfaces are drawn into the
// room probe, the floor reflector and the main view.
export function architecture(id,maps){
  const kind=halls.indexOf(id)
  const room=new T.Group(),parts=[]
  const night={value:0},probe={value:0}
  function add(g,c,k=stone){
    projectUV(g,k===wood)
    const a=new Float32Array(g.attributes.position.count*3)
    for(let i=0;i<a.length;i+=3)a.set(c,i)
    g.setAttribute('color',new T.BufferAttribute(a,3))
    parts[k]??=[]
    parts[k].push(g)
  }
  function box(x,y,z,w,h,d,c,k,yaw=0,roll=0){
    add(new T.BoxGeometry(w,h,d).rotateZ(roll).rotateY(yaw).translate(x,y,z),c,k)
  }
  function ring(r,y,h,c,k){
    add(new T.CylinderGeometry(r,r,h,144,1,true).translate(0,y,0),c,k)
  }
  function disk(inner,outer,y,c,k){
    add(new T.RingGeometry(inner,outer,144).rotateX(-Math.PI/2).translate(0,y,0),c,k)
  }
  function radial(a,r,y,w,h,d,c,k,roll=0){
    box(sin(a)*r,y,cos(a)*r,w,h,d,c,k,a,roll)
  }
  const silver=[.48,.51,.53],ash=[.32,.31,.29],dark=[.035,.041,.05]
  const gold=[.51,.25,.087],warm=[4.7,2.65,1.18],white=[4.3,4.65,5.1]
  if(kind===1){
    // Glass curtain wall, mullions, split piers and coffered roof.
    for(let j=0;j<4;j++){
      const a=j*tau/4
      const bay=(x,y,w,h,d,r,c,k,roll=0)=>box(x*cos(a)+r*sin(a),y,r*cos(a)-x*sin(a),w,h,d,c,k,a,roll)
      for(let n=-6;n<=6;n++){
        bay(n*1.8,2.33,.052,4.7,.115,10.8,dark,metal)
        if(n<6)bay(n*1.8+.9,2.35,1.75,4.65,.012,10.8,[.8,.9,1],glass)
      }
      for(const y of [.16,3.65,4.55])bay(0,y,21.6,.065,.12,10.8,dark,metal)
      bay(0,.065,21.6,.13,.28,10.7,ash)
      bay(0,4.48,21.6,.32,.82,10.4,ash)
      bay(0,4.29,20.8,.035,.065,10.08,white,light)
      for(const x of [-5.4,0,5.4]){
        for(const s of [-1,1])bay(x+.94*s,2.3,.32,5.03,.46,8.4,silver,stone,-s*.38)
        bay(x,.115,.64,.23,.69,8.4,ash)
        bay(x,.245,.57,.035,.58,8.4,dark,metal)
      }
    }
    for(let n=-6;n<=6;n++){
      for(const a of [0,tau/4]){
        radial(a,n*1.8,4.73,21.8,.32,.14,silver,stone)
        radial(a,n*1.8,4.56,21.8,.028,.17,ash,metal)
        radial(a,n*1.8+.9,4.92,21.6,.07,.04,dark,metal)
      }
    }
    box(0,4.96,0,21.8,.012,21.8,[.8,.9,1],glass)
  }else if(kind===2){
    // Oak fins and bronze collars around a recessed oculus.
    ring(11,2.45,5,[.22,.104,.045],wood)
    ring(10.78,.14,.28,[.095,.053,.029],metal)
    ring(10.76,.29,.036,warm,light)
    ring(10.76,4.17,.085,warm,light)
    ring(10.7,4.55,.66,ash,stone)
    for(let i=0;i<288;i++){
      const a=tau*i/288
      const variation=.82+.18*sin(51*a)
      radial(a,10.86,2.23,.135,3.79,.22,[.39*variation,.165*variation,.063*variation],wood)
    }
    for(let i=0;i<12;i++){
      const a=tau*(i+.5)/12
      const pier=(r,y,h,c,k)=>add(new T.CylinderGeometry(r,r,h,48).translate(sin(a)*8.25,y,cos(a)*8.25),c,k)
      pier(.34,2.2,4.4,[.63,.53,.4],stone)
      for(const y of [.145,4.23])pier(.348,y,.29,gold,metal)
      pier(.351,.295,.019,warm,light)
    }
    for(let i=0;i<120;i++)radial(tau*i/120,7.65,4.46,.14,.26,6.65,[.35,.16,.06],wood)
    disk(4.21,11.2,4.61,ash,stone)
    ring(4.27,4.55,.52,gold,metal)
    disk(4.08,4.32,4.28,[.44,.36,.29],stone)
    ring(4.08,4.35,.14,warm,light)
    ring(4.18,5.06,1.33,[.65,.61,.53],stone)
    disk(0,4.22,5.7,[1.45,1.32,1.14],light)
    for(const r of [5.3,9.8])disk(r,r+.038,4.31,warm,light)
  }else{
    // Chamfered ribs form a continuous light line over both shoulders.
    const ice=[.025,.47,1],red=[1,.019,.075]
    function tube(points,color,radius=.035){
      const path=neonTube(points)
      for(const [k,scale,sides] of [[6,.63,12],[7,1,16],[8,4.6,12]]){
        add(new T.TubeGeometry(path,points.length===2?1:200,radius*scale,sides),color,k)
      }
    }
    for(const s of [-1,1]){
      box(s*7.6,2.65,0,.2,5.3,34,[.028,.04,.075],wall)
      box(0,2.65,s*16,15.4,5.3,.2,dark,wall)
      for(const y of [.2,.32,2.88])tube([[s*7.41,y,-15.8],[s*7.41,y,15.8]],y<.3?red:ice,.023)
      for(let i=0;i<6;i++){
        const y=.14+i*.1
        tube([[-7,y,s*15.85],[7,y,s*15.85]],i===0?red:ice,.013)
      }
    }
    box(0,5.34,0,15.5,.1,33,dark,wall)
    for(let i=-6;i<=6;i++){
      const z=i*2.55
      {
        const x=7.12,y=4.99,b=1.37,d=.34,c=[.084,.098,.14],k=metal
        for(const s of [-1,1]){
          box(s*x,(y-b)/2,z,d,y-b+.03,d*1.2,c,k)
          box(s*(x-b/2),y-b/2,z,d,b*Math.SQRT2+.025,d*1.2,c,k,0,s*tau/8)
        }
        box(0,y,z,2*(x-b)+.035,d,d*1.2,c,k)
      }
      const x=6.865,y=4.735,b=1.26
      tube([[-x,.045,z],[-x,y-b,z],[b-x,y,z],[x-b,y,z],[x,y-b,z],[x,.045,z]],i%3===0?red:ice,.046)
    }
    for(const x of [-2.1,2.1]){
      // Diffusers behind the twin tubes keep the roof paint legible from above.
      box(x,4.705,0,.37,.022,31.2,[1.75,1.87,2.1],light)
      for(const dx of [-.105,.105])tube([[x+dx,4.61,-15.6],[x+dx,4.61,15.6]],[.37,.74,1])
    }
  }

  parts.forEach((batch,k)=>{
    const mesh=new T.Mesh(mergeGeometries(batch),k>=6?neonSurface(k,night,probe):surface(k,maps,night,probe,id))
    room.add(mesh)
    batch.forEach(g=>g.dispose())
  })
  return {room,light:maps.light,night,probe,dispose(){
    for(const mesh of room.children){mesh.geometry.dispose();mesh.material.dispose()}
  }}
}
