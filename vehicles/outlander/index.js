import * as T from 'three'
import {prepare,finishes} from './car.js'

function pose(id,aspect,open){
  const index=['overview','profile','rear','detail','roof'].indexOf(id)
  const [angle,height,distance]=[[.78,1.65,7.95],[Math.PI/2,1.25,8.25],[2.39,1.65,8.45],[0,.912,1.16],[Math.PI/2,9.25,.0001]][index]
  const portrait=aspect<1
  const radius=distance*Math.max(1,(index===3?1.72:1.37)/aspect)
  const target=index===3?new T.Vector3(.35,.84,2.15):new T.Vector3(0,portrait?.75:.88,0)
  const pos=new T.Vector3(Math.sin(angle)*radius,height+(radius-distance)*.13,Math.cos(angle)*radius)
  if(index===3)pos.add(new T.Vector3(.35,0,2.15))
  if(index===4){
    // A tiny horizontal offset keeps the up axis defined at the pole.
    target.set(0,.88,0)
    if(portrait){
      target.z=-.42
      pos.set(0,Math.max(open?19:16.9,(open?8.8:6.2)/aspect),target.z-.0001)
    }
    else pos.set(.0001,Math.max(9.25,12.6/aspect),0)
  }
  return {pos,target,minDistance:index===3 ? .68 : 2.6}
}

export function outlander(url){
  return {
    url,finishes,pose,
    footprint:[.65,1.76,.786,1.353],
    prepare(scene){
      const car=scene.getObjectByName('Car')
      if(!car?.userData.doors)throw Error('Expected the processed Outlander model with door metadata')
      return prepare(car)
    }
  }
}
