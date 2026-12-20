import {tesla} from './tesla.js'
import {bugatti} from './bugatti.js'
import {finishParts} from '../showroom/finishes.js'
import {vehicle} from '../showroom/index.js'
import {fitRoadsterTrim,levelRoadster} from './roadster.js'

const base=import.meta.env.BASE_URL+'models/'
const hdrUrl=base+'studio_small_09_1k.hdr'
const finishes=[
  ['Arancio','#f87906',.72,.32],['Blu','#2065b9',.79,.335],
  ['Verde','#69bf20',.88,.36],['Bianco','#e6e6e8',.62,.32],
  ['Rosso','#a60d14',.9,.37],['Nero','#15171c',.86,.34]
]
function tune(root){
  const seen=new Set()
  root.traverse(({material:m})=>{
    if(!m || seen.has(m))return
    seen.add(m)
    if(m.name==='CUIR'){m.color.set(0x231f20);m.roughness=.64}
    if(m.name==='TIRE32')m.color.set(0x1c1c1c)
    if(m.name==='caliper'){m.color.set(0xd95d09);m.roughness=.35}
    if(m.name==='headlight_plastic'){m.color.set(0x34353a);m.roughness=.24}
    if(!m.isMeshPhysicalMaterial||!m.clearcoat)return
    // Imported roughness/metalness textures encode the original finish.
    m.roughnessMap=m.metalnessMap=null
    if(m.name==='Carbon_R')m.map=null
  })
  const roles=new Map([
    ['tire','rubber'],['pneu.005','rubber'],['brake_disk','rotor'],
    ['material','alloy'],['CRBN_JANTE','carbon'],['Carbon_M','carbon'],['caliper','enamel']
  ])
  finishParts(root,name=>roles.get(name))
}
export const catalog={
  'model-y':{
    brand:'Tesla',model:'Model Y',trim:'Performance',year:'2026',label:'Model Y 2026',
    source:'https://sketchfab.com/3d-models/2026-tesla-model-y-performance-8a0bc252f9da4015a02a7bd99efd4847',
    artist:'BloxBloger',nonCommercial:true,vehicle:tesla(base,hdrUrl)
  },
  bugatti:{
    brand:'Bugatti',label:'Chiron 300+',model:'Chiron',trim:'Super Sport 300+',year:'2021',
    artist:'vasu30122009',license:'CGTrader RF (no AI)',
    source:'https://www.cgtrader.com/free-3d-models/car/sport-car/bugatti-chiron-super-sports-300',
    vehicle:bugatti(base,hdrUrl)
  },
  aventador:{
    brand:'Lamborghini',model:'Aventador',trim:'SVJ',year:'Coupé',artist:'SDC Performance',
    source:'https://sketchfab.com/3d-models/lamborghini-aventador-svj-sdc-free-784e4656aca649cca55d6b18740a19b2',
    vehicle:vehicle({
      hdrUrl,bevel:true,url:base+'aventador/scene.gltf',aoUrl:base+'aventador.ao',length:4.94,mirrorGlass:'mirror',wheels:[.916,1.252,1.638],
      paint:['paint'],windows:['glass'],glass:['glass_trans','glass_lens'],finishes,tune,
      lights:{emission_1:[0xf5faff,2,10],light_glow_back:[0xff1305,.6,4]}
    })
  },
  centenario:{
    brand:'Lamborghini',model:'Centenario',trim:'Roadster',year:'',artist:'SDC Performance',
    source:'https://sketchfab.com/3d-models/lamborghini-centenario-roadster-sdc-938d3e3642cf4ea895c62c2a4bf6fc08',
    vehicle:vehicle({
      hdrUrl,bevel:true,url:base+'roadster.glb',aoUrl:base+'roadster.ao',length:4.98,mirrorGlass:'material_31',wheels:[.851,1.23,1.47],
      paint:['Carbon_R','Material'],windows:['material_32'],glass:['Glass'],finishes:[finishes[1],finishes[0],...finishes.slice(2)],
      tune(root){fitRoadsterTrim(root);levelRoadster(root);tune(root)},
      lights:{LIGT_BLC:[0xf5faff,.64,8],LIGT_RED:[0xff1808,.5,4]}
    })
  }
}
