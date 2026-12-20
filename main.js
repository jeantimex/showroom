import {createIcons,SlidersHorizontal,Rotate3d,Moon,Maximize,CarFront,Warehouse,ChevronDown} from 'lucide'
import {createShowroom,views,halls} from './showroom/index.js'
import {catalog} from './vehicles/catalog.js'

createIcons({icons:{SlidersHorizontal,Rotate3d,Moon,Maximize,CarFront,Warehouse,ChevronDown}})
const $=s=>document.querySelector(s)
const pressed=(el,on)=>el.setAttribute('aria-pressed',on)
const buttons=[...document.querySelectorAll('nav button')]
const controls=[...document.querySelectorAll('#effects input')]
const initialView=()=>location.hash==='#roof'?'roof':'overview'
let app
const hallPicker=$('#hall')
function selectedHall(){
  const id=new URL(location.href).searchParams.get('hall')
  return halls.includes(id)?id:'studio'
}
hallPicker.onchange=async()=>{
  const url=new URL(location.href)
  url.searchParams.set('hall',hallPicker.value)
  history.pushState(null,'',url)
  await app.setHall(hallPicker.value)
}
const picker=$('#model')
for(const [id,item] of Object.entries(catalog))picker.add(new Option(item.label??item.model+' '+item.trim,id))
const loading=$('#loading')
function mount(id){
  app?.dispose()
  picker.value=id
  hallPicker.value=selectedHall()
  const {vehicle,model,brand,trim,year,source,artist,license,nonCommercial}=catalog[id]
  document.title='Forma Studio · '+model+' '+trim
  $('canvas').setAttribute('aria-label',model+' 3D view. Drag to orbit and scroll to zoom.')
  $('.label').textContent=year?brand+'  /  '+year:brand
  $('h1').replaceChildren(model+' ',Object.assign(document.createElement('span'),{textContent:trim}))
  $('#artist').textContent=artist
  $('#artist').href=source
  $('#license').textContent=license??(nonCommercial?'CC BY-NC 4.0':'CC BY 4.0')
  $('#license').href=license?source:'https://creativecommons.org/licenses/by'+(nonCommercial?'-nc':'')+'/4.0/'
  $('#colors').replaceChildren()
  $('#doors').hidden=true
  for(const el of controls)el.checked=true
  loading.textContent='Loading '+model
  document.body.append(loading)
  app=createShowroom($('canvas'),{
    vehicle,initialView:initialView(),initialHall:hallPicker.value,
    hallAssets:import.meta.env.BASE_URL+'halls/',
    onHallError(error,current){
      console.warn('Hall assets unavailable',error)
      hallPicker.value=current
      const url=new URL(location.href)
      url.searchParams.set('hall',current)
      history.replaceState(null,'',url)
      const message=document.createElement('div')
      message.setAttribute('role','status')
      message.className='hall-error'
      message.textContent='Hall unavailable. Please try again.'
      document.body.append(message)
      setTimeout(()=>message.remove(),3500)
    },
    onProgress:value=>loading.textContent='Loading '+model+' · '+Math.round(100*value)+'%',
    onChange({view,spin,open,finish,night,hall}){
      document.body.classList.toggle('gallery',hall!=='studio'&&!window.__app)
      document.body.classList.toggle('alpine',hall==='alpine')
      document.body.classList.toggle('tunnel',hall==='vector')
      if(view)$('.title').hidden=view==='detail'||view==='roof'
      buttons.forEach((b,i)=>pressed(b,views[i]===view))
      pressed($('#spin'),spin)
      pressed($('#doors'),open)
      pressed($('#night'),night)
      $('#doors span').textContent=open?'Close doors':'Open doors'
      $('#finish').textContent=app.finishes[finish]?.[0]??''
      $('#finish').style.setProperty('--paint',app.finishes[finish]?.[1]??'transparent')
      Array.from($('#colors').children).forEach((b,j)=>pressed(b,finish===j))
    }
  })
  app.finishes.forEach(([name,hex],i)=>{
    const b=document.createElement('button')
    b.title=name
    b.setAttribute('aria-label',name)
    b.style.setProperty('--paint',hex)
    b.onclick=()=>app.setColor(i)
    $('#colors').append(b)
  })
  const mounted=app
  app.ready.then(ok=>{
    if(!ok || app!==mounted)return
    loading.remove()
    $('#doors').hidden=!app.hasDoors
  }).catch(error=>{
    if(app!==mounted)return
    console.error(error)
    loading.textContent='Model unavailable. Select another vehicle.'
  })
  if(new URLSearchParams(location.search).has('capture')){
    document.querySelectorAll('header,footer,.title').forEach(el=>el.style.display='none')
    window.__app={
      camera:app.camera,scene:app.scene,get hall(){return app.hall},get frames(){return app.frames},get settled(){return app.settled},
      applyShot({state,camera}){
        if(views.includes(state.id))app.view(state.id,true)
        else app.setCamera(camera)
        const red=app.finishes.findIndex(([name])=>name==='Red Diamond')
        if(red>=0)app.setColor(red)
        app.setEffects({night:state.night})
      }
    }
  }
}
function selected(){
  const key=new URL(location.href).searchParams.get('car')
  return Object.hasOwn(catalog,key)?key:'model-y'
}
picker.onchange=()=>{
  const url=new URL(location.href)
  url.searchParams.set('car',picker.value)
  history.pushState(null,'',url)
  mount(picker.value)
}
window.addEventListener('popstate',()=>{if(picker.value!==selected())mount(selected())
  else if(hallPicker.value!==selectedHall()){hallPicker.value=selectedHall();app.setHall(hallPicker.value)}})
mount(selected())
buttons.forEach((el,i)=>el.onclick=()=>app.view(views[i]))
window.addEventListener('hashchange',()=>app.view(initialView()))
const toggle=e=>e.currentTarget.getAttribute('aria-pressed')!=='true'
$('#night').onclick=e=>app.setEffects({night:toggle(e)})
$('#effects').onchange=()=>app.setEffects(Object.fromEntries(controls.map(el=>[el.id,el.checked])))
$('#spin').onclick=e=>app.setSpin(toggle(e))
$('#doors').onclick=e=>app.setDoors(toggle(e))
$('#full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
