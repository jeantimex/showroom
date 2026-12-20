import {optics,plate} from './optics.js'
import * as T from 'three'

export const finishes=[
  ['Moonstone Gray','#6a7d93',.92,.38],
  ['White Diamond','#f1f0ea',.08,.46],
  ['Sterling Silver','#c2c6c9',.96,.38],
  ['Red Diamond','#8a0d16',.72,.36],
  ['Cosmic Blue','#14305f',.85,.36],
  ['Black Diamond','#090a0d',.75,.34]
]

const doorOpening={value:0}
const occlusionStrength={value:1}
function surface(material, paint=false){
  material.customProgramCacheKey=()=>paint?'metallic-paint':'vertex-ao'
  material.onBeforeCompile=s=>{
    s.uniforms.opening=doorOpening
    s.uniforms.aoStrength=occlusionStrength
    s.vertexShader='attribute float _ao; varying float occlusion; varying vec3 localPos; varying vec3 carPoint;\n'+s.vertexShader
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        carPoint=(modelMatrix*vec4(position,1.)).xyz; occlusion=_ao; localPos=position*length(modelMatrix[0].xyz);`)
    s.fragmentShader='uniform float aoStrength,opening; varying float occlusion; varying vec3 localPos; varying vec3 carPoint;\n'+s.fragmentShader
      .replace('#include <aomap_fragment>',`
        // Tint the cabin only within the window belt and lift the bake as doors open.
        vec3 inside=(1.-smoothstep(vec3(.82,.68,1.50),vec3(.9,.78,1.65),abs(carPoint-vec3(0.,.90,-.45))));
        float shade=1.-.5*inside.x*inside.y*inside.z*(1.-opening);
        float baked=mix(occlusion,max(.42,occlusion),opening);
        #ifdef ROOF_CONTACT
        {
          // Roof and fin share a mesh. Follow the sloping sheet metal in metres
          // and leave the fin, hatch seam and surrounding vertex bake intact.
          vec2 p=carPoint.xz+vec2(0.,1.507);
          float height=carPoint.y-(1.659+.05*p.y);
          float mask=(1.-smoothstep(.002,.004,abs(height)))
                    *(1.-smoothstep(.075,.119,abs(p.x)))
                    *(1.-smoothstep(.107,.148,abs(p.y)));
          // Approximate the tapered base with a rounded, soft contact shadow.
          float radius=.027+.005*clamp(p.y/.067,-1.,1.);
          float tip=max(0.,p.y-.024)*.45;
          float tail=max(0.,-p.y-.069);
          float gap=max(0.,length(vec2(p.x,tip+tail))-radius);
          float contact=.985-.46*exp(-gap*90.)-.12*exp(-gap*33.);
          baked=mix(baked,contact,mask);
        }
        #endif
        float ao=mix(1.,baked*shade,aoStrength);
        reflectedLight.indirectDiffuse*=ao;
        reflectedLight.indirectSpecular*=ao;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect*=ao;
        #endif
      `)
    // The cabin blocks softbox reflections travelling back across the hood.
    if(paint) s.fragmentShader=s.fragmentShader.replace('#include <lights_physical_fragment>',`
      #include <lights_physical_fragment>
      vec3 f0=material.specularColorBlended;
      material.specularF90=.02+1.2*max(f0.r,max(f0.g,f0.b));
      material.roughness+=.048*smoothstep(.35,1.4,length(fwidth(carPoint*2600.)));
      vec3 ray=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
      vec3 a=(vec3(-.76,1.08,-2.15)-carPoint)/(ray+1.e-6);
      vec3 b=(vec3(.76,1.6,1.21)-carPoint)/(ray+1.e-6);
      vec3 enter=min(a,b),exitPoint=max(a,b);
      float t0=max(enter.x,max(enter.y,enter.z));
      float t1=min(exitPoint.x,min(exitPoint.y,exitPoint.z));
      float slope=2.*ray.y+ray.z;
      float glass=(3.41-2.*carPoint.y-carPoint.z)/(slope+1.e-6);
      if(slope>0.)t1=min(t1,glass);
      else t0=max(t0,glass);

      float cabin=1.-.82*step(.01,t0)*smoothstep(0.,.45,t1-t0);
    `).replace('float ao=mix','float ao=cabin*mix').replace('#include <normal_fragment_maps>',`
      vec3 cell=floor(localPos*1900.);
      vec3 grain=fract(sin(vec3(dot(cell,vec3(11.,72.,31.)),dot(cell,vec3(23.,43.,7.)),dot(cell,vec3(13.,5.,29.))))*4917.)-.5;
      float fade=1.-smoothstep(.0003,.002,length(fwidth(localPos)));
      normal=normalize(normal+grain*.04*fade);
    `).replace('#include <clearcoat_normal_fragment_maps>',`
      #ifdef USE_CLEARCOAT
      clearcoatNormal=normalize(clearcoatNormal+.001*sin(localPos.yzx*617.)*fade);
      #endif
    `)
  }
  return material
}

export function prepare(car){
  const paint=surface(new T.MeshPhysicalMaterial({clearcoat:1,clearcoatRoughness:.028,side:T.FrontSide}),true)
  const roof=surface(new T.MeshPhysicalMaterial({color:0x08090b,metalness:.32,roughness:.3,clearcoat:1,clearcoatRoughness:.04,side:T.FrontSide}),true)
  roof.defines.ROOF_CONTACT=1
  const lights=optics(surface)
  car.traverse(m=>{
    if(!m.isMesh)return
    const mat=m.material, name=mat.name
    const part=lights.resolve(m)
    if(/^License_Plate(__|_Back)/.test(m.name))m.material=surface(plate(m))
    else if(/^body-PHEV/.test(name))m.material=paint
    else if(/^(roof-|bootroof-|Material_7351)/.test(name))m.material=roof
    else if(part)m.material=part
    else{
      if(mat.transmission){mat.transmission=0;mat.transparent=true;mat.opacity=.48}
      if(mat.transparent){mat.depthWrite=false;mat.side=T.FrontSide}
      if(name==='Material_7255'){mat.color.set(0x171719);mat.roughness=.65;mat.metalness=0}
      if(mat.isMeshStandardMaterial)surface(mat)
    }
  })
  // The reference flags reflections that travel away from the camera across the studio.
  const seen=new Set()
  car.traverse(({material:mat})=>{
    if(!mat?.isMeshStandardMaterial || seen.has(mat))return
    seen.add(mat)
    const compile=mat.onBeforeCompile
    mat.onBeforeCompile=function(s,renderer){
      compile.call(this,s,renderer)
      s.fragmentShader=s.fragmentShader.replace('#include <lights_fragment_maps>',`
        #include <lights_fragment_maps>
        #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
          vec3 bounce=inverseTransformDirection(reflect(-geometryViewDir,normal),viewMatrix);
          float span=length(bounce.xz),range=length(cameraPosition.xz);
          float away=-dot(bounce.xz,cameraPosition.xz)/max(.0001,span*range);
          float mask=smoothstep(.3,.9,away)*smoothstep(.2,.6,span)
            *(1.-smoothstep(.42,.72,bounce.y))*smoothstep(1.4,3.2,range);
          float flag=1.-.58*mask;
          radiance*=flag;
          iblIrradiance*=flag;
          #ifdef USE_CLEARCOAT
            clearcoatRadiance*=flag;
          #endif
        #endif
      `)
    }
  })
  const hinges=car.userData.doors.map(d=>[car.getObjectByName(d.node),new T.Quaternion(...d.open).normalize()])
  return {
    optics:lights.configure,
    effects(coat,ao){
      paint.clearcoat=roof.clearcoat=Number(coat)
      paint.needsUpdate=roof.needsUpdate=true
      occlusionStrength.value=Number(ao)
    },
    color(index){
      const [,hex,metal,rough]=finishes[index]
      paint.color.set(hex)
      paint.metalness=metal
      paint.roughness=rough
    },
    doors(t){doorOpening.value=t;for(const [node,q] of hinges)node.quaternion.identity().slerp(q,t)}
  }
}
