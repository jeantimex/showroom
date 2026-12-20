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
