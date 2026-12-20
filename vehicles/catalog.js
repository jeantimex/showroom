import {vehicle} from '../showroom/index.js'
import {outlander} from './outlander/index.js'

const base=import.meta.env.BASE_URL+'models/'
const finishes=[
  ['Arancio','#db5907',.91,.375],['Blu','#284f99',.93,.38],
  ['Verde','#96ce23',.88,.36],['Bianco','#e6e6e8',.62,.32],
  ['Rosso','#a60d14',.9,.37],['Nero','#15171c',.86,.34]
]
function tune(root){
  root.traverse(({material:m})=>{
    if(!m)return
    if(m.name==='CUIR'){m.color.set(0x231f20);m.roughness=.64}
    if(m.name==='TIRE32')m.color.set(0x1c1c1c)
    if(m.name==='CRBN_JANTE'){m.metalness=.84;m.roughness=.29}
    if(m.name==='material'){m.color.set(0x45454a);m.metalness=.85;m.roughness=.25}
    if(m.name==='glass' || m.name==='material_32'){
      m.color.set(0x171c22);m.roughness=.045;m.opacity=.46;m.depthWrite=false
    }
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
      url:base+'aventador/scene.gltf',aoUrl:base+'aventador.ao',length:4.94,wheels:[.9,1.28,1.63],
      paint:['paint'],glass:['glass_trans','glass_lens'],finishes,tune,
      lights:{emission_1:[0xf5faff,2,10],light_glow_back:[0xff1305,.6,4]}
    })
  },
  centenario:{
    brand:'Lamborghini',model:'Centenario',trim:'Roadster',year:'Roadster',
    source:'https://sketchfab.com/3d-models/lamborghini-centenario-roadster-sdc-938d3e3642cf4ea895c62c2a4bf6fc08',
    vehicle:vehicle({
      url:base+'roadster.glb',aoUrl:base+'roadster.ao',length:4.98,wheels:[.94,1.23,1.47],
      paint:['Carbon_R','Material'],glass:['Glass'],finishes:[finishes[1],finishes[0],...finishes.slice(2)],tune,
      lights:{LIGT_BLC:[0xf5faff,.64,8],LIGT_RED:[0xff1808,.5,4]}
    })
  }
}
