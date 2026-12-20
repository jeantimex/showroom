import {Vector3} from 'three'

// The ends of three interior strips protrude through the negative-X door
// skin on this Centenario export. Keep the outer shell and AO indices intact.
export function fitRoadsterTrim(root){
  root.updateMatrixWorld(true)
  const point=new Vector3()
  for(const [name,material,limit] of [
    ['Object_45','CUIR',-.915],
    ['Object_33','Material.012',-.935],
    ['Object_41','PLAS',-.935]
  ]){
    const mesh=root.getObjectByName(name)
    if(mesh?.material?.name!==material)continue
    const {position}=mesh.geometry.attributes
    const inverse=mesh.matrixWorld.clone().invert()
    for(let i=0;i<position.count;i++){
      point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld)
      if(point.x>=limit || point.z<.47 || point.z>.65 || point.y<.34 || point.y>.71)continue
      point.x=limit
      point.applyMatrix4(inverse)
      position.setXYZ(i,point.x,point.y,point.z)
    }
    position.needsUpdate=true
    mesh.geometry.computeBoundingBox()
    mesh.geometry.computeBoundingSphere()
  }
}
