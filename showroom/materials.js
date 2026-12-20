import * as T from 'three'

export function metallicPaint(mat,height){
  mat.defines.SHOWROOM_PAINT=1
  mat.clearcoatRoughness=.038
  mat.onBeforeCompile=s=>{
    s.uniforms.carHeight={value:height}
    s.vertexShader=`
      varying vec3 paintPoint;
      #ifdef PANEL_BEVEL
        attribute vec4 panelEdge;
        varying vec4 crease;
      #endif
    `+s.vertexShader.replace('#include <project_vertex>',`
      #ifdef PANEL_BEVEL
        crease=vec4(normalMatrix*panelEdge.xyz/max(length(normalMatrix*normal),.00001),panelEdge.w);
      #endif
      paintPoint=(modelMatrix*vec4(transformed,1.)).xyz;
      #include <project_vertex>
    `)
    s.fragmentShader=`
      varying vec3 paintPoint;
      uniform float carHeight;
      vec3 paintNoise(vec3 p){
        p=fract(p*vec3(.1031,.1030,.0973));
        p+=dot(p,p.yxz+33.33);
        return fract((p.xxy+p.yxx)*p.zyx)-.5;
      }
      vec3 peelNoise(vec3 p){
        vec3 i=floor(p),f=smoothstep(0.,1.,fract(p));
        vec3 x=vec3(1,0,0),y=x.zxy,z=x.yzx;
        return mix(
          mix(mix(paintNoise(i),paintNoise(i+x),f.x),mix(paintNoise(i+y),paintNoise(i+x+y),f.x),f.y),
          mix(mix(paintNoise(i+z),paintNoise(i+x+z),f.x),mix(paintNoise(i+y+z),paintNoise(i+x+y+z),f.x),f.y),f.z);
      }
      #ifdef PANEL_BEVEL
        varying vec4 crease;
      #endif
    `+s.fragmentShader
      .replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        vec3 bevel=vec3(0.);
        #ifdef PANEL_BEVEL
          // A subpixel bevel can turn a single sample into a full-strength
          // highlight. Fade the normal offset as its projected width shrinks.
          const float bevelWidth=.00165;
          float pixels=bevelWidth/max(fwidth(crease.w),1.e-6);
          float resolved=smoothstep(.75,2.75,pixels);
          bevel=crease.xyz*faceDirection*(1.-smoothstep(0.,bevelWidth,crease.w))*resolved;
          normal=normalize(normal+bevel);
        #endif
        vec3 cell=floor(paintPoint*1850.);
        vec3 grain=paintNoise(cell);
        float sampleSize=length(fwidth(paintPoint));
        float fade=1.-smoothstep(.00045,.003,sampleSize);
        vec3 flakeNormal=normalize(normal+grain*.22*fade);
        float grazing=1.-saturate(dot(normal,normalize(vViewPosition)));
        float flakeWeight=.24*metalnessFactor*(1.-grazing*grazing);
        // A longer path through tinted binder darkens the base at grazing angles.
        diffuseColor.rgb*=mix(vec3(1.),pow(max(diffuseColor.rgb,vec3(.001)),vec3(.18)),grazing*grazing);
      `).replace('#include <clearcoat_normal_fragment_maps>',`
        #include <clearcoat_normal_fragment_maps>
        #ifdef USE_CLEARCOAT
          float peelFade=1.-smoothstep(.001,.011,sampleSize);
          vec3 peel=peelNoise(paintPoint*385.);
          clearcoatNormal=normalize(clearcoatNormal+bevel+.004*peel*peelFade);
        #endif
      `).replace('#include <lights_physical_fragment>',`
        #include <lights_physical_fragment>
        vec3 f0=material.specularColorBlended;
        material.specularF90=.12+.78*max(f0.r,max(f0.g,f0.b));
        material.roughness+=.025*(1.-fade);
      `).replace('#include <lights_fragment_maps>',`
        #include <lights_fragment_maps>
        #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
          // Average the flakes into a wider reflection lobe in distant views.
          vec3 flakes=getIBLRadiance(geometryViewDir,flakeNormal,mix(.205,.095,fade));
          radiance=mix(radiance,flakes,flakeWeight);
        #endif
      `).replace('#include <aomap_fragment>',`
        #include <aomap_fragment>
        float heightLight=mix(.64,1.,smoothstep(0.,.58,paintPoint.y/carHeight));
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
