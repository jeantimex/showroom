// Diagnostic only. Toggle one public renderer setting per frame sequence,
// then measure the effect on the full image and the lamp housing.
import {chromium} from 'playwright'
import {PNG} from 'pngjs'

function difference(base,image,includeLamp){
  let total=0,region=0,n=0
  for(let i=0;i<image.data.length;i+=4){
    const x=i/4%image.width,y=Math.floor(i/(4*image.width))
    const delta=Math.abs(image.data[i+1]-base.data[i+1])
    total+=delta
    if(x>415 && x<625 && y>200 && y<432){region+=delta;n++}
  }
  return {
    frame:(total/(image.width*image.height)).toFixed(2),
    lamp:includeLamp?(region/n).toFixed(2):null
  }
}

const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:960,height:540}})
  await page.goto('https://hpe-testdrive-demo.vercel.app/?capture=1&paint=red&lazy=1')
  await page.waitForFunction(()=>window.__app?.frames>90)
  for(const id of ['lamp','night','overview']){
    await page.evaluate(async id=>{
      const camera=id==='overview'
        ?{position:[5.591,1.65,5.652],target:[0,.88,0],fov:29}
        :{position:[1.24,.91,2.99],target:[.74,.847,2.05],fov:29}
      await window.__app.applyShot({state:{scene:'studio',paint:'red',night:id==='night'},camera})
    },id)
    await page.waitForTimeout(800)
    let base
    const rows=[]
    for(const mode of ['base','ao','bloom','lens','falloff','restore']){
      await page.evaluate(async mode=>{
        const a=window.__app
        a.environments.uniforms.lensFlag.value=mode==='falloff'?0:.58
        a.post.uniforms.aoStrength.value=mode==='ao'?0:1
        a.post.bloomPass.strength.value=mode==='bloom'?0:.16
        for(const m of a.car.meshes)if(m.material.name==='lens')m.visible=mode!=='lens'
        const start=a.frames
        while(a.frames<start+28)await new Promise(requestAnimationFrame)
      },mode)
      const pixels=PNG.sync.read(await page.screenshot())
      if(!base)base=pixels
      else rows.push({id,mode,...difference(base,pixels,id!=='overview')})
    }
    console.table(rows)
  }
}finally{await browser.close()}
