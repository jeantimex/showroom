import * as T from 'three'

export function metallicPaint(mat,height){
  mat.defines.SHOWROOM_PAINT=1
  mat.clearcoatRoughness=.052
  mat.onBeforeCompile=s=>{
    s.uniforms.carHeight={value:height}
    s.vertexShader='varying vec3 paintPoint;\n'+s.vertexShader.replace('#include <project_vertex>',`
      paintPoint=(modelMatrix*vec4(transformed,1.)).xyz;
      #include <project_vertex>
    `)
    s.fragmentShader='varying vec3 paintPoint;uniform float carHeight;\n'+s.fragmentShader
      .replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        vec3 cell=floor(paintPoint*1400.);
        vec3 grain=fract(sin(vec3(dot(cell,vec3(11.,72.,31.)),dot(cell,vec3(23.,43.,7.)),dot(cell,vec3(13.,5.,29.))))*4917.)-.5;
        float fade=1.-smoothstep(.0004,.003,length(fwidth(paintPoint)));
        normal=normalize(normal+grain*.065*fade);
      `).replace('#include <clearcoat_normal_fragment_maps>',`
        #include <clearcoat_normal_fragment_maps>
        #ifdef USE_CLEARCOAT
          clearcoatNormal=normalize(clearcoatNormal+.0016*sin(paintPoint.yzx*570.)*fade);
        #endif
      `).replace('#include <lights_physical_fragment>',`
        #include <lights_physical_fragment>
        vec3 f0=material.specularColorBlended;
        material.specularF90=.02+1.2*max(f0.r,max(f0.g,f0.b));
        material.roughness+=.045*(1.-fade);
      `).replace('#include <aomap_fragment>',`
        #include <aomap_fragment>
        float heightLight=mix(.43,1.,smoothstep(0.,.68,paintPoint.y/carHeight));
        reflectedLight.indirectDiffuse*=heightLight;
        reflectedLight.indirectSpecular*=heightLight;
      `)
  }
}

export function applyBake(root,bytes,strength){
  let offset=0
  const materials=new Set()
  root.traverse(node=>{
    if(!node.isMesh)return
    const count=node.geometry.attributes.position.count
    node.geometry.setAttribute('studioAO',new T.BufferAttribute(bytes.subarray(offset,offset+count),1,true))
    offset+=count
    for(const m of [node.material].flat())if(m.isMeshStandardMaterial&&!m.transparent)materials.add(m)
  })
  if(offset!==bytes.length)throw Error('Vehicle AO does not match the loaded mesh')
  for(const mat of materials){
    const compile=mat.onBeforeCompile
    mat.defines.STUDIO_AO=1
    mat.onBeforeCompile=function(s,renderer){
      compile.call(this,s,renderer)
      s.uniforms.bakeAmount=strength
      s.vertexShader='attribute float studioAO; varying float visibility;\n'+s.vertexShader
        .replace('#include <begin_vertex>','#include <begin_vertex>\nvisibility=studioAO;')
      s.fragmentShader='varying float visibility; uniform float bakeAmount;\n'+s.fragmentShader
        .replace('#include <aomap_fragment>',`
          #include <aomap_fragment>
          float cavity=mix(1.,mix(.12,1.,visibility),bakeAmount);
          reflectedLight.indirectDiffuse*=cavity;
          reflectedLight.indirectSpecular*=cavity;
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect*=cavity;
          #endif
        `)
    }
  }
}

export function studioReflections(car){
  // The reference flags reflections that travel away from the camera across the studio.
  const seen=new Set()
  car.traverse(({material})=>{
    for(const mat of [material].flat())apply(mat)
  })
  function apply(mat){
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
  }
}
