import {vehicle} from '../showroom/index.js'
import {outlander} from './outlander/index.js'
import {fitRoadsterTrim} from './roadster.js'

const base=import.meta.env.BASE_URL+'models/'
const hdrUrl=base+'studio_small_09_1k.hdr'
const finishes=[
  ['Arancio','#f87906',.72,.32],['Blu','#2065b9',.79,.335],
  ['Verde','#96ce23',.88,.36],['Bianco','#e6e6e8',.62,.32],
  ['Rosso','#a60d14',.9,.37],['Nero','#15171c',.86,.34]
]
function tune(root){
  root.traverse(({material:m})=>{
    if(!m)return
    if(m.name==='CUIR'){m.color.set(0x231f20);m.roughness=.64}
    if(m.name==='tire'||m.name==='pneu.005'){m.roughness=.76;m.metalness=0;m.color.multiplyScalar(1.26)}
    if(m.name==='TIRE32')m.color.set(0x1c1c1c)
    if(m.name==='CRBN_JANTE'){m.metalness=.72;m.roughness=.26;m.color.multiplyScalar(1.65)}
    if(m.name==='material'){m.color.set(0x58595c);m.metalness=.85;m.roughness=.25}
    if(m.name==='caliper'){m.color.set(0xd95d09);m.roughness=.35}
    if(m.name==='headlight_plastic'){m.color.set(0x34353a);m.roughness=.24}
    if(!m.isMeshPhysicalMaterial||!m.clearcoat)return
    // Imported roughness/metalness textures encode the original finish.
    m.roughnessMap=m.metalnessMap=null
    if(m.name==='Carbon_R')m.map=null
  })
}
export const catalog={
  outlander:{
    brand:'Mitsubishi',model:'Outlander',trim:'PHEV',year:'2026',
    vehicle:outlander(import.meta.env.VITE_CAR_URL || base+'outlander.glb')
  },
  aventador:{
    brand:'Lamborghini',model:'Aventador',trim:'SVJ',year:'Coupé',
    source:'https://sketchfab.com/3d-models/lamborghini-aventador-svj-sdc-free-784e4656aca649cca55d6b18740a19b2',
    vehicle:vehicle({
      hdrUrl,bevel:true,url:base+'aventador/scene.gltf',aoUrl:base+'aventador.ao',length:4.94,wheels:[.9,1.28,1.63],
      paint:['paint'],windows:['glass'],glass:['glass_trans','glass_lens'],finishes,tune,
      lights:{emission_1:[0xf5faff,2,10],light_glow_back:[0xff1305,.6,4]}
    })
  },
  centenario:{
    brand:'Lamborghini',model:'Centenario',trim:'Roadster',year:'Roadster',
    source:'https://sketchfab.com/3d-models/lamborghini-centenario-roadster-sdc-938d3e3642cf4ea895c62c2a4bf6fc08',
    vehicle:vehicle({
      hdrUrl,bevel:true,url:base+'roadster.glb',aoUrl:base+'roadster.ao',length:4.98,wheels:[.94,1.23,1.47],
      paint:['Carbon_R','Material'],windows:['material_32'],glass:['Glass'],finishes:[finishes[1],finishes[0],...finishes.slice(2)],
      tune(root){fitRoadsterTrim(root);tune(root)},
      lights:{LIGT_BLC:[0xf5faff,.64,8],LIGT_RED:[0xff1808,.5,4]}
    })
  }
}
