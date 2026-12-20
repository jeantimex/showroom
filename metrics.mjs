import fs from 'node:fs'
import {PNG} from 'pngjs'
const root='screenshots/'
const ids=fs.readdirSync(root).filter(f=>f.endsWith('-ref.png')).map(f=>f.slice(0,-8))
if(ids.length!==14)throw Error('Incomplete reference set')
const results=[]
for(const id of ids){
  const read=(side,ext)=>fs.readFileSync(root+id+'-'+side+'.'+ext)
  const [a,b]=['ref','local'].map(side=>PNG.sync.read(read(side,'png')))
  const [c,d]=['ref','local'].map(side=>JSON.parse(read(side,'json')))
  const camera=Math.max(...c.position.map((v,i)=>Math.abs(v-d.position[i])),Math.abs(c.fov-d.fov),1-Math.abs(c.rotation.reduce((s,x,i)=>s+x*d.rotation[i],0)))
  const {width,height}=a
  if(width!==b.width||height!==b.height||camera>1e-6)throw Error('Camera or size mismatch '+id)
  let error=0,score=0,blocks=0,different=0
  const diff=new PNG({width,height})
  for(let y=0;y<height;y+=8)for(let x=0;x<width;x+=8){
    let u=0,v=0,p=0,q=0,r=0,n=0
    for(let j=y;j<Math.min(height,y+8);j++)for(let i=x;i<Math.min(width,x+8);i++){
      const k=4*(j*width+i)
      let l=0,m=0,peak=0
      for(let ch=0;ch<3;ch++){
        const s=a.data[k+ch],t=b.data[k+ch],delta=Math.abs(s-t)
        error+=delta
        peak=Math.max(peak,delta)
        const w=[.2126,.7152,.0722][ch]
        l+=s*w;m+=t*w
        diff.data[k+ch]=Math.min(255,delta*4)
      }
      if(peak>20)different++
      diff.data[k+3]=255
      u+=l;v+=m;p+=l*l;q+=m*m;r+=l*m;n++
    }
    u/=n;v/=n
    score+=(2*u*v+6.5025)*(2*(r/n-u*v)+58.5225)/((u*u+v*v+6.5025)*(p/n-u*u+q/n-v*v+58.5225))
    blocks++
  }
  fs.writeFileSync(root+id+'-diff.png',PNG.sync.write(diff))
  const mae=+(error/(width*height*3)).toFixed(2),ssim=+(score/blocks).toFixed(4)
  results.push({id,mae,ssim,pct:+(different*100/(width*height)).toFixed(2)})
}
console.table(results)
console.log('Mean MAE / SSIM',...['mae','ssim'].map(k=>results.reduce((s,r)=>s+r[k],0)/results.length))
fs.writeFileSync(root+'results.json',JSON.stringify(results,null,2))
// Compare each shot against the reviewed run, so other angles cannot hide a regression.
const baseline=JSON.parse(fs.readFileSync(root+'baseline.json'))
for(const row of results){
  const prior=baseline.find(r=>r.id===row.id)
  if(!prior || row.ssim<prior.ssim-.01 || row.mae>prior.mae+1){
    console.error('Visual drift',row.id,row,prior)
    process.exitCode=1
  }
}
