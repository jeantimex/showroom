import {resolve,dirname} from 'node:path'
// Offline only. Geometry order follows the same GLTFLoader traversal as the viewer.
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js'
import {Box3,Vector3} from 'three'
globalThis.self=globalThis
globalThis.createImageBitmap=async()=>({width:1,height:1})
globalThis.ProgressEvent=class{}
const [input,output]=process.argv.slice(2)
let data=readFileSync(input)
if(input.endsWith('.gltf')){
  const doc=JSON.parse(data)
  for(const buffer of doc.buffers){
    const bytes=readFileSync(resolve(dirname(input),buffer.uri))
    buffer.uri='data:application/octet-stream;base64,'+bytes.toString('base64')
  }
  for(const image of doc.images)image.uri='data:image/png;base64,AA=='
  data=Buffer.from(JSON.stringify(doc))
}
const {scene}=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'')
scene.updateMatrixWorld()
const scale=5/new Box3().setFromObject(scene,true).getSize(new Vector3()).z
const positions=[],normals=[],faces=[]
let count=0
scene.traverse(m=>{
  if(!m.isMesh)return
  const g=m.geometry.clone().applyMatrix4(m.matrixWorld)
  const p=g.attributes.position,n=g.attributes.normal
  const v=new Vector3()
  for(let i=0;i<p.count;i++){
    positions.push(...v.fromBufferAttribute(p,i).multiplyScalar(scale).toArray())
    normals.push(...v.fromBufferAttribute(n,i).normalize().toArray())
  }
  if(!m.material.transparent && !/glass/i.test(m.material.name)){
    for(let i=0;i<(g.index?.count??p.count);i++)faces.push(count+(g.index?g.index.getX(i):i))
  }
  count+=p.count
})
console.log(input,count,'vertices',faces.length/3,'triangles')
const bytes=array=>Buffer.from(array.buffer)
const result=spawnSync(process.env.PYTHON||'python',[fileURLToPath(new URL('./bake.py',import.meta.url)),output],{
  stdio:['pipe','inherit','inherit'],
  input:Buffer.concat([bytes(new Uint32Array([count])),bytes(new Float32Array(positions)),bytes(new Float32Array(normals)),bytes(new Uint32Array(faces))])
})
if(result.status!==0)throw result.error??Error('Bake failed')
