import * as T from 'three'

// Keep reflected radiance independent of the amount of light passing through.
// Blend in linear HDR: reflected light + background * transmittance * (1-F).
export function glazing(transmittance, ior=1.5, reflection=1, windshield=false){
  const mat=new T.MeshPhysicalMaterial({
    color:0,ior,roughness:.02,metalness:0,specularIntensity:reflection,
    transparent:true,depthWrite:false,blending:T.CustomBlending,
    blendSrc:T.OneFactor,blendDst:T.OneMinusSrcAlphaFactor,
  })
  // Roof and lamp covers retain their original transmissive alpha.
  mat.blendSrcAlpha=T.ZeroFactor
  mat.blendDstAlpha=T.OneMinusSrcAlphaFactor
  mat.customProgramCacheKey=()=> 'glazing-'+windshield
  mat.onBeforeCompile=s=>{
    s.uniforms.through={value:transmittance}
    s.fragmentShader='uniform float through;\n'+s.fragmentShader.replace('#include <opaque_fragment>',`
      float f0=pow((ior-1.)/(ior+1.),2.);
      float facing=clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.);
      float weight=specularIntensity;
      ${windshield?'weight=mix(weight,.42,smoothstep(.22,.42,abs(inverseTransformDirection(normal,viewMatrix).z))); outgoingLight*=weight/specularIntensity;':''}
      float F=weight*mix(f0,1.,pow(1.-facing,5.));
      gl_FragColor=vec4(outgoingLight,1.-through*(1.-F));
    `)
  }
  return mat
}

// Keep some of the interior contact shading visible through cabin windows.
// Alpha feeds only the occlusion pass. RGB still uses Fresnel transmission.
function windowGlass(transmission,shade,ior,reflection){
  const mat=glazing(transmission,ior,reflection)
  mat.roughness=.015
  mat.blendDstAlpha=T.ConstantAlphaFactor
  mat.blendAlpha=shade
  return mat
}

export function optics(surface){
  const metal=(color,roughness,metalness=1)=>surface(new T.MeshStandardMaterial({color,roughness,metalness}))
  const lamps=[]
  function emitter(color,roughness,metalness,day,night,power=1,floor=1,gain=0){
    const mat=metal(color,roughness,metalness)
    mat.emissive.setRGB(...(day>0?[.86,.93,1]:[1,.97,.93]))
    lamps.push({mat,day,night})
    const compile=mat.onBeforeCompile
    mat.customProgramCacheKey=()=> 'emitter-'+[power,floor,gain].join('-')
    mat.onBeforeCompile=s=>{
      compile(s)
      s.fragmentShader=s.fragmentShader.replace('#include <emissivemap_fragment>',`
        float cosine=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
        totalEmissiveRadiance*=${floor.toFixed(3)}+${gain.toFixed(3)}*pow(cosine,${power.toFixed(2)});
      `)
    }
    return mat
  }
  const chrome=metal(0xcfd1d4,.05), lampMetal=metal(0xc2c6cc,.13)
  const plastic=metal(0x323234,.74,0)
  const piano=surface(new T.MeshPhysicalMaterial({color:0x030304,roughness:.22,clearcoat:1,clearcoatRoughness:.03}))
  const lens=glazing(.93)
  const low=emitter(0x9a9ea5,.3,1,0,11.77,12,.04,1.6)
  const materials={
    Material_6963:metal(0x3a2412,.6,.4),
    Material_7005:metal(0xacacac,.3),
    Material_6958:chrome,Material_6972:chrome,Material_7002:lampMetal,
    Material_6946:plastic,Material_6944:plastic,Material_6990:piano,
    'highgloss-black':piano,PillarsExterior:piano,
    ClearGlass:lens,Material_4010:lens,glass:windowGlass(.59,.565,1.8,.91),
    'glass-darker':windowGlass(.19,.51,1.52,1),Material_4011:glazing(.14,1.52),
    Material_7316:surface(new T.MeshPhysicalMaterial({color:0x85888e,metalness:1,roughness:.37,clearcoat:1,clearcoatRoughness:.1})),
    Material_3976:new T.MeshStandardMaterial({color:0x1a1a1c,transparent:true,opacity:.8,roughness:.08,depthWrite:false})
  }
  // Several parts share one GLB material. Mesh roles must take precedence.
  const tail=new T.MeshPhysicalMaterial({color:0x5c0206,roughness:.06,transparent:true,opacity:.72,depthWrite:false,clearcoat:1,clearcoatRoughness:.03})
  materials.Red_Glass=materials.Material_7347=tail
  const tailCore=metal(0x3a0406,.3,0)
  const tailGuide=metal(0x2a0305,.25,0)
  const parts=[
    [/^Windshield__/,windowGlass(.60,.53,1.8,.445)],
    [/^Fog_Lamp_Glass/,glazing(.54,1.8,.9,true)],
    [/^Wheel_Ark_Reflector/,surface(new T.MeshPhysicalMaterial({color:0xa63c02,roughness:.2,clearcoat:1,clearcoatRoughness:.05}))],
    [/^(Taillight_Light_low|Trunk_Taillight_light_low)/,tailCore],
    [/^(Taillight_Light_Glass_low|Trunk_Taillight_Glass_low)/,tailGuide],
    [/^(Taillight_Reflector_low|Trunk_Taillight_Reflector_low)/,metal(0x7a1a1c,.16)],
    [/^Brake_Indicator_Light_low/,metal(0x47050a,.35,0)],
    [/^mLight_Daylight_light/,emitter(0xd8dbe0,.25,0,3.4,2.4,1.6,.25,.75)],
    [/^Daylight_Turn_Tight/,emitter(0xcfd2d6,.22,1,.748,.528)],
    [/^Daylight_Corner/,emitter(0xd8dbe0,.35,0,1.25,.6)],
    [/^mLight_Headlamp_Base/,emitter(0xcfd2d6,.2,1,2.5,2.4)],
    [/^(Chrome_Headlamp_Type_A_Reflector\d*__Material$|Chrome_Reflector|WhiteRibbedReflector)/,low],
    [/^Fog_Lamp_Core/,metal(0x8a8c90,.3)],

  ]
  return {
    resolve(mesh){return parts.find(([pattern])=>pattern.test(mesh.name))?.[1] ?? materials[mesh.material.name]},
    configure(nightMode,glass,emit){
      const tailPower=nightMode && emit ? 3.4 : 0
      tailCore.emissive.setRGB(1,.035,.012).multiplyScalar(tailPower)
      tailGuide.emissive.copy(tailCore.emissive).multiplyScalar(.35)
      lens.visible=glass
      for(const {mat,day,night} of lamps)mat.emissiveIntensity=emit?(nightMode?night:day):0
    }
  }
}

// The GLB plate has no artwork. Project a generated label onto its front face.
export function plate(mesh){
  const canvas=document.createElement('canvas')
  canvas.width=1024
  canvas.height=512
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#0b0b0c'
  ctx.fillRect(0,0,1024,512)
  ctx.strokeStyle='#c9ccd0'
  ctx.lineWidth=9
  ctx.beginPath()
  ctx.roundRect(30,30,964,452,30)
  ctx.stroke()
  ctx.textAlign='center'
  ctx.fillStyle='#eef0f3'
  ctx.font='bold 122px Arial'
  ctx.textBaseline='middle'
  ctx.letterSpacing='12px'
  ctx.fillText('OUTLANDER',518,226,964)
  ctx.fillStyle='#babdc0'
  ctx.font='500 58px Arial'
  ctx.letterSpacing='40px'
  ctx.fillText('PHEV',532,366)
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  const g=mesh.geometry
  g.computeBoundingBox()
  const {min,max}=g.boundingBox
  const p=g.attributes.position, uv=new T.BufferAttribute(new Float32Array(p.count*2),2)
  for(let i=0;i<p.count;i++){
    const x=(p.getX(i)-min.x)/(max.x-min.x)
    uv.setXY(i,mesh.name.includes('Back')?1-x:x,(p.getY(i)-min.y)/(max.y-min.y))
  }
  g.setAttribute('uv',uv)
  return new T.MeshStandardMaterial({map,roughness:.42})
}
