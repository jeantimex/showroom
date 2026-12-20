import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {PNG} from 'pngjs'

const browser=await chromium.launch({channel:'chrome'})
const base=process.env.SHOWROOM_URL || 'http://localhost:5173/'
const errors=[]
try{
  const p=await browser.newPage({viewport:{width:1280,height:720}})
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  p.on('response',r=>{if(r.status()>=400)errors.push(r.url())})
  const settle=hall=>p.waitForFunction(h=>window.__app?.hall===h && window.__app.settled,hall)
  const switchTo=async hall=>{
    await p.evaluate(h=>{
      const picker=document.querySelector('#hall')
      picker.value=h
      picker.dispatchEvent(new Event('change'))
    },hall)
    await settle(hall)
  }
  const capture=async path=>{
    const {data}=PNG.sync.read(await p.screenshot({path}))
    let dark=0,bright=0
    for(let i=1;i<data.length;i+=4){
      if(data[i]<85)dark++
      if(data[i]>130)bright++
    }
    assert(dark>1000 && bright>1000,'Missing light or shadow in frame')
    return data
  }
  for(const [car,hero] of [['aventador','alpine'],['centenario','rotunda'],['outlander','vector']]){
    await p.goto(base+'?capture=1&car='+car+'&hall='+hero)
    await settle(hero)
    const day=await capture('screenshots/hall-'+hero+'.png')
    await p.evaluate(()=>document.querySelector('#night').click())
    await settle(hero)
    const night=await capture(hero==='vector'?'screenshots/hall-vector-night.png':undefined)
    if(hero==='vector'){
      let cyan=0,pink=0
      for(let i=0;i<night.length/3;i+=4){
        const [r,g,b]=night.subarray(i,i+3)
        if(b>215 && g>145 && r<135)cyan++
        if(r>220 && g<135 && b>50)pink++
      }
      assert(cyan>300 && pink>300,'Missing neon glow in the upper tunnel')
    }
    let changed=0
    for(let i=1;i<day.length;i+=4)if(Math.abs(day[i]-night[i])>8)changed++
    assert(changed>day.length/40,hero+' night lighting did not change')
    await p.evaluate(()=>window.__app.applyShot({state:{id:'roof',night:false}}))
    await settle(hero)
    await capture()
    await p.evaluate(()=>window.__app.applyShot({state:{id:'overview',night:false}}))
    for(const hall of ['alpine','rotunda','vector'].filter(h=>h!==hero)){
      await switchTo(hall)
      await capture()
    }
    await switchTo('studio')
    await capture()
    assert.deepEqual(errors,[])
    console.log(car,'passed')
  }
}finally{await browser.close()}
