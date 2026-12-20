import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {PNG} from 'pngjs'
const browser=await chromium.launch({channel:'chrome'})
const base=process.env.SHOWROOM_URL || 'http://localhost:5173/'
const errors=[]
try{
  const p=await browser.newPage({viewport:{width:1050,height:650}})
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await p.route(/^https?:/,route=>{
    if(new URL(route.request().url()).origin===new URL(base).origin)return route.continue()
    errors.push(route.request().url())
    return route.abort()
  })
  await p.goto(base+'?capture=1')
  const settle=()=>p.waitForFunction(()=>window.__app?.settled,null,{timeout:20000})
  await settle()
  for(const id of ['aventador','centenario','outlander']){
    await p.evaluate(id=>{
      const picker=document.querySelector('#model')
      picker.value=id
      picker.dispatchEvent(new Event('change'))
    },id)
    await settle()
    assert.equal(await p.getAttribute('#doors','hidden')===null,id==='outlander')
    const before=PNG.sync.read(await p.screenshot())
    await p.evaluate(()=>document.querySelector('#colors button:nth-child(2)').click())
    await settle()
    const after=PNG.sync.read(await p.screenshot())
    let changed=0
    for(let i=0;i<before.data.length;i+=4)if(Math.abs(before.data[i]-after.data[i])>15)changed++
    assert(changed>1000,id+' paint did not change')
    for(const view of ['detail','roof','rear','profile']){
      await p.evaluate(id=>window.__app.applyShot({state:{id,night:id==='rear'}}),view)
      await settle()
    }
    console.log(id,'paint pixels changed',changed)
  }
  // A grazing angle used to turn the thin bevel into a dotted white line.
  await p.setViewportSize({width:740,height:390})
  await p.goto(base+'?capture=1&car=centenario')
  await settle()
  for(const dx of [-.004,0,.004]){
    await p.evaluate(dx=>window.__app.applyShot({
      state:{id:'mirror',night:false},
      camera:{target:[1.025,.832,.666],position:[1.315+dx,.787,.956],fov:29}
    }),dx)
    await settle()
    const {data,width}=PNG.sync.read(await p.screenshot())
    // Count isolated bright pixels along the lower shell, above the window trim.
    const luma=(x,y)=>{
      const i=4*(y*width+x)
      return .2126*data[i]+.7152*data[i+1]+.0722*data[i+2]
    }
    assert(luma(350,75)>luma(350,205)+15,'Expected the illuminated mirror shell')
    let spikes=0
    for(let x=330;x<410;x++)for(let y=244;y<261;y++){
      if(luma(x,y)>Math.max(luma(x,y-1),luma(x,y+1))+25)spikes++
    }
    console.log('Mirror edge brightness spikes',dx,spikes)
    assert(spikes<=2,'Specular aliasing on the lower mirror edge')
  }
  // Interior trim used to pierce the blue panel below the mirror and above the intake.
  await p.setViewportSize({width:820,height:570})
  await p.evaluate(()=>window.__app.applyShot({
    state:{id:'door',night:false},
    camera:{target:[-.94,.555,.48],position:[-2.39,.695,.08],fov:29}
  }))
  await settle()
  const door=PNG.sync.read(await p.screenshot())
  for(const [x,y,w,h] of [[402,171,13,20],[475,311,52,45]]){
    let black=0
    for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++){
      if(door.data[(j*door.width+i)*4+2]<25)black++
    }
    assert(black<3,'Exposed trim on Centenario door near '+x+','+y)
  }
  await p.setViewportSize({width:1050,height:650})
  await p.goto(base+'embed.html')
  await p.waitForFunction(()=>!document.querySelector('[role=status]').textContent.includes('…'))
  await p.setInputFiles('input[type=file]','public/models/roadster.glb')
  await p.waitForSelector('#paint:enabled')
  await p.selectOption('#paint','Carbon_R')
  await p.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('换色'))
  await p.setViewportSize({width:390,height:844})
  await p.waitForFunction(()=>document.querySelector('canvas').width===document.querySelector('canvas').clientWidth)
  await p.click('#spin')
  assert.equal(await p.getAttribute('#spin','aria-pressed'),'true')
  assert.deepEqual(errors,[])
  console.log('Local GLB, material selection and container resize passed')
}finally{await browser.close()}
