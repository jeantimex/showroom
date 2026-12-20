import {underground} from './garage.js'
import {fluorescentFixtures} from './fluorescent.js'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {neonTube,neonSurface} from './neon.js'
import {projectUV,surface} from './hall-materials.js'
import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

export const halls=['studio','alpine','rotunda','vector','garage']
const tau=2*Math.PI
const {sin,cos}=Math
const stone=0,wood=1,metal=2,light=3,glass=4,wall=5

// Project the static piers once along the same sun ray as the ceiling grid.
// A single soft mask keeps the shadows fixed while the camera moves.
function projectPiers(piers,sun){
  const size=1536,span=24
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=size
  const ctx=canvas.getContext('2d')
  const path=new Path2D()
  for(const g of piers){
    const p=g.attributes.position
    const points=Array.from({length:p.count},(_,i)=>{
      const y=Math.max(0,p.getY(i))
      return [(p.getX(i)-sun.x*y)/span+.5,(p.getZ(i)-sun.y*y)/span+.5]
    })
    const indices=g.index.array
    for(let i=0;i<indices.length;i+=3){
      const [x,y]=points[indices[i]], [u,v]=points[indices[i+1]], [a,b]=points[indices[i+2]]
      // Keep one winding so the back faces cannot cancel the silhouette.
      if((u-x)*(b-y)<=(a-x)*(v-y))continue
      path.moveTo(x*size,y*size)
      path.lineTo(u*size,v*size)
      path.lineTo(a*size,b*size)
      path.closePath()
    }
  }
  ctx.filter='blur(4px)'
  ctx.fill(path)
  const texture=new T.CanvasTexture(canvas)
  texture.flipY=false
  texture.anisotropy=4
  return {texture,sun,span}
}
// Merge architectural elements once. The same surfaces are drawn into the
// room probe, the floor reflector and the main view.
export function architecture(id,maps){
  if(id==='garage')return underground(maps)
  const kind=halls.indexOf(id)
  const room=new T.Group(),parts=[]
  const night={value:0},probe={value:0}
  let shadows
  function add(g,c,k=stone,customUV=false){
    if(!customUV)projectUV(g,k===wood)
    const a=new Float32Array(g.attributes.position.count*3)
    for(let i=0;i<a.length;i+=3)a.set(c,i)
    g.setAttribute('color',new T.BufferAttribute(a,3))
    parts[k]??=[]
    parts[k].push(g)
  }
  function box(x,y,z,w,h,d,c,k,yaw=0,roll=0){
    const g=new T.BoxGeometry(w,h,d).rotateZ(roll).rotateY(yaw).translate(x,y,z)
    add(g,c,k)
    return g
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
  const gold=[.68,.41,.18],warm=[3.8,1.94,.69],white=[4.3,4.65,5.1]
  if(kind===1){
    const piers=[]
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
        for(const s of [-1,1])piers.push(bay(x+.94*s,2.3,.32,5.03,.46,8.4,silver,stone,-s*.38))
        piers.push(bay(x,.115,.64,.23,.69,8.4,ash))
        bay(x,.245,.57,.035,.58,8.4,dark,metal)
      }
    }
    shadows=projectPiers(piers,new T.Vector2(-1.23,.37))
    for(let n=-6;n<=6;n++){
      for(const a of [0,tau/4]){
        radial(a,n*1.8,4.73,21.8,.32,.14,silver,stone)
        radial(a,n*1.8,4.56,21.8,.028,.17,ash,metal)
        radial(a,n*1.8+.9,4.92,21.6,.07,.04,dark,metal)
      }
    }
    // Continuous show lights recessed along the two inner roof beams.
    for(const x of [-1.8,1.8])box(x,4.54,0,.127,.016,8.9,[8,8.1,8.25],light)
    box(0,4.96,0,21.8,.012,21.8,[.8,.9,1],glass)
  }else if(kind===2){
    // Mill the boards in local space so the grain follows each length,
    // including the radial ceiling beams. Offset each cut on the veneer.
    function board(i,count,r,y,w,h,d,ceiling=false){
      const a=tau*i/count
      const g=new RoundedBoxGeometry(w,h,d,1,.009)
      const {uv,position}=g.attributes
      for(let j=0;j<uv.count;j++){
        const u=(position.getX(j)+position.getZ(j))/.92+i*.618034
        uv.setXY(j,u,position.getY(j)/2.4+i*.381966)
      }
      if(!g.index)g.setIndex(Array.from({length:uv.count},(_,j)=>j))
      if(ceiling)g.rotateX(Math.PI/2)
      g.translate(0,y,r).rotateY(a)
      const tone=.88+.12*sin(i*45.17)
      add(g,[.87*tone,.64*tone,.42*tone],wood,true)
    }
    // Turn the trim and rounded opal diffuser from a shared cross-section.
    function fixture(r,y,h,x=0,z=0){
      const sign=r>1?-1:1
      const lathe=(section,c,k)=>{
        const path=section.map(([u,v])=>new T.Vector2(r+u*sign,y+v))
        add(new T.LatheGeometry(path,r>1?288:80).translate(x,0,z),c,k,true)
      }
      for(const side of [-1,1]){
        lathe([[-.027,0],[.003,0],[.007,.004],[.007,.014],[.004,.018],[-.027,.018]]
          .map(([u,v])=>[u,side*(h+v)]),gold,metal)
      }
      lathe([[0,-h],[.003,-h*.76],[.004,0],[.003,h*.76],[0,h]],warm,light)
    }
    ring(11,2.45,5,[.15,.095,.055],wood)
    ring(10.78,.14,.28,[.24,.13,.06],metal)
    fixture(10.72,.29,.015)
    fixture(10.72,4.17,.031)
    ring(10.7,4.55,.66,ash,stone)
    for(let i=0;i<288;i++)board(i,288,10.86,2.23,.146,3.79,.22)
    for(let i=0;i<12;i++){
      const a=tau*(i+.5)/12,x=sin(a)*8.25,z=cos(a)*8.25
      const column=new T.CylinderGeometry(.34,.34,3.84,80,1,true)
      const uv=column.attributes.uv
      for(let j=0;j<uv.count;j++)uv.setXY(j,uv.getX(j)+i*.25,uv.getY(j))
      add(column.rotateY(a).translate(x,2.2,z),[.78,.77,.75],stone,true)
      for(const y of [.145,4.23]){
        add(new T.CylinderGeometry(.35,.35,.29,80).translate(x,y,z),gold,metal)
        for(const offset of [-.105,.105]){
          add(new T.CylinderGeometry(.352,.352,.009,80).translate(x,y+offset,z),[.15,.08,.04],metal)
        }
      }
      fixture(.351,.304,.01,x,z)
    }
    for(let i=0;i<120;i++)board(i,120,7.65,4.46,.14,6.65,.26,true)
    disk(4.21,11.2,4.61,ash,stone)
    ring(4.27,4.55,.52,gold,metal)
    disk(4.08,4.32,4.28,[.44,.36,.29],stone)
    fixture(4.08,4.36,.055)
    ring(4.18,5.06,1.33,[.65,.61,.53],stone)
    disk(0,4.22,5.7,[1.45,1.32,1.14],light)
    for(const r of [5.3,9.8]){
      disk(r-.015,r+.053,4.31,gold,metal)
      disk(r,r+.038,4.307,warm,light)
    }
  }else{
    // Chamfered ribs form a continuous light line over both shoulders.
    const ice=[.025,.47,1],red=[1,.019,.075]
    function tube(points,color,radius=.035){
      const path=neonTube(points)
      for(const [k,scale,sides] of [[6,.63,12],[7,1,16],[8,4.6,12]]){
        add(new T.TubeGeometry(path,path.rings.length-1,radius*scale,sides),color,k)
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
      tube([[-x,.212,z],[-x,y-b,z],[b-x,y,z],[x-b,y,z],[x,y-b,z],[x,.212,z]],i%3===0?red:ice,.046)
      for(const s of [-1,1]){
        // A stepped steel shoe spans the upright and the glass tube.
        const base=(w,h,d,cy,c)=>{
          const g=new RoundedBoxGeometry(w,h,d,1,.009)
          if(!g.index)g.setIndex(Array.from({length:g.attributes.position.count},(_,j)=>j))
          add(g.translate(s*7.02,cy,z),c,metal)
        }
        base(.69,.04,.56,.018,[.25,.28,.33])
        base(.62,.122,.49,.097,[.58,.62,.7])
        const ring=(r,h,cy,c)=>add(new T.CylinderGeometry(r,r,h,32).translate(s*x,cy,z),c,metal)
        ring(.083,.066,.187,silver)
        ring(.089,.013,.218,[.85,.88,.95])
        ring(.057,.014,.229,dark)
        for(const dz of [-.175,.175]){
          add(new T.CylinderGeometry(.019,.019,.014,6).translate(s*6.79,.162,z+dz),silver,metal)
        }
      }
    }
    fluorescentFixtures(room,night,probe)
  }

  parts.forEach((batch,k)=>{
    const mesh=new T.Mesh(mergeGeometries(batch),k>=6?neonSurface(k,night,probe):surface(k,maps,night,probe,id))
    room.add(mesh)
    batch.forEach(g=>g.dispose())
  })
  return {room,light:maps.light,night,probe,shadows,dispose(){
    shadows?.texture.dispose()
    for(const mesh of room.children){mesh.dispose?.();mesh.geometry.dispose();mesh.material.dispose()}
  }}
}
