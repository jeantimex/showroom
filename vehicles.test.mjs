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
