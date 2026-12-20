import {chromium} from 'playwright'
import fs from 'node:fs'
const root='screenshots'
fs.mkdirSync(root,{recursive:true})
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:960,height:540},deviceScaleFactor:1})
page.on('pageerror',e=>{console.error(e);process.exitCode=1})
page.on('console',m=>{if(m.type()==='error'){console.error(m.text().slice(0,200));process.exitCode=1}})
const ref=process.argv.includes('--reference')
const orbit=(angle,r=7.95,y=1.65)=>[r*Math.sin(angle),y,r*Math.cos(angle)]
const shots=[
  ['antenna',[-.29,3.42,-2.33],[0,1.72,-1.53]],
  ['detail',[.35,.912,3.31],[.35,.84,2.15]],
  ['overview',orbit(.78)],['front',orbit(0,7,1.22)],['profile',orbit(Math.PI/2,8.25,1.25)],
  ['rear',orbit(2.39,8.45)],['back',orbit(Math.PI,7,1.22)],
  ['rear-right',orbit(-2.39,8.45)],['right',orbit(-Math.PI/2,8.25,1.25)],
  ['front-right',orbit(-.78)],['high',orbit(.68,8,4.8)],['roof',[.0001,9.25,0]],
  ['lamp',[1.24,.91,2.99],[.74,.847,2.05]],
  ['badge',[0,.98,3.01],[0,.95,2.21]],
  ['windshield',[.53,1.86,3.03],[0,1.34,.66]],
  ['side-window',[2.54,1.58,1.09],[.73,1.29,.24]],
  ['rear-window',[2.65,1.55,-.88],[.72,1.3,-.88]],
  ['night',orbit(.78)],['night-lamp',[.35,.912,3.31],[.35,.84,2.15]]
]
try{
  await page.goto(ref?'https://hpe-testdrive-demo.vercel.app/?capture=1&paint=red&lazy=1':(process.env.SHOWROOM_URL||'http://localhost:5173/')+'?capture=1',{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>window.__app?.frames>10,null,{timeout:60000})
  if(ref)await page.waitForTimeout(2200)
  for(const [id,position,target=[0,.88,0]] of shots){
    if(process.env.SHOT && !process.env.SHOT.split(',').includes(id))continue
    const shot={state:{id,night:id.startsWith('night'),paint:'red',scene:'studio'},camera:{position,target,fov:29}}
    const actual=await page.evaluate(async shot=>{
      const app=window.__app
      await app.applyShot(shot)
      // The overhead rig sits between the roof camera and the vehicle.
      // Hide only its visible cards after the environment has already been baked.
      const panels=app.environments?.studio.group.children.filter(m=>/^(bank|line-)/.test(m.name))??[]
      for(const panel of panels)panel.visible=shot.state.id!=='roof'
      const start=app.frames
      while(app.frames-start<20) await new Promise(requestAnimationFrame)
      if(app.settled===false)throw new Error('Frame accumulation incomplete for '+shot.state.id)
      return {position:app.camera.position.toArray(),rotation:app.camera.quaternion.toArray(),fov:app.camera.fov}
    },shot)
    console.log(id,actual.position.map(x=>x.toFixed(3)),actual.fov)
    const path=root+'/'+id+(ref?'-ref':'-local')
    fs.writeFileSync(path+'.json',JSON.stringify(actual))
    if(ref && (id==='detail'||process.env.SHOT))await page.waitForTimeout(1700)
    await page.screenshot({path:path+'.png'})
  }
}finally{await browser.close()}
