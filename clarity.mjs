import {PNG} from 'pngjs'
import fs from 'node:fs'
const patches=[
 ['badge',360,200,240,155],
 ['overview',375,340,93,91],
 ['profile',201,290,145,115],
 ['windshield',357,183,188,138],
 ['side-window',450,184,205,120],
 ['rear-window',262,195,290,95],
 ['lamp',420,206,200,217],
 ['detail',40,285,445,125],
 ['roof',435,198,275,151]
]
function measure(image,x,y,w,h){
  const {width,data}=image
  const gray=p=>.2126*data[p]+.7152*data[p+1]+.0722*data[p+2]
  let g=0,hf=0
  for(let i=y;i<y+h;i++)for(let j=x;j<x+w;j++){
    const p=(i*width+j)*4, k=4*width
    for(const step of [4,k]){
      const diff=Math.abs(gray(p+step)-gray(p))
      g+=Math.max(0,diff-2)
      hf+=Math.max(0,Math.abs(gray(p-step)-2*gray(p)+gray(p+step))-4)
    }
  }
  return [g,hf].map(v=>+(v/(w*h*2)).toFixed(3))
}
for(const [id,...rect] of patches){
 const scores=['ref','prior','local'].map(s=>measure(PNG.sync.read(fs.readFileSync('screenshots/'+id+'-'+s+'.png')),...rect))
 console.log(id,scores)
}
