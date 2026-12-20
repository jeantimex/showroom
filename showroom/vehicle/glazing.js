// Build optical glass for multiple overlapping panes. Its blend factors preserve the independent
// reflection and transmission terms.
import * as T from 'three'

// Keep reflected radiance independent of the amount of light passing through.
// Blend in linear HDR: reflected light + background * transmittance * (1-F).
export function glazing(
  transmittance,
  ior = 1.5,
  reflection = 1,
  windshield = false,
  thickness = 0,
) {
  const mat = new T.MeshPhysicalMaterial({
    color: 0,
    ior,
    roughness: 0.02,
    metalness: 0,
    specularIntensity: reflection,
    transparent: true,
    depthWrite: false,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
  })
  // Roof and lamp covers retain their original transmissive alpha.
  mat.blendSrcAlpha = T.ZeroFactor
  mat.blendDstAlpha = T.OneMinusSrcAlphaFactor
  if (thickness)
    mat.userData.pane = {
      behind: { value: null },
      focal: { value: 0 },
      paneThickness: { value: thickness },
    }
  mat.customProgramCacheKey = () => 'glazing-' + windshield + '-' + Boolean(thickness)
  mat.onBeforeCompile = (s) => {
    if (thickness) {
      Object.assign(s.uniforms, mat.userData.pane)
      s.fragmentShader =
        'uniform sampler2D behind;uniform float focal,paneThickness;\n' + s.fragmentShader
    }
    s.uniforms.through = { value: transmittance }
    s.fragmentShader =
      'uniform float through;\n' +
      s.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      float f0=pow((ior-1.)/(ior+1.),2.);
      float facing=clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.);
      float weight=specularIntensity;
      ${windshield ? 'weight=mix(weight,.42,smoothstep(.22,.42,abs(inverseTransformDirection(normal,viewMatrix).z))); outgoingLight*=weight/specularIntensity;' : ''}
      float F=weight*mix(f0,1.,pow(1.-facing,5.));
      float transmitted=through*(1.-F);
      ${
        thickness
          ? `
        if(focal>0.){
          // A parallel-sided pane restores the incident direction at exit.
          // Project only the lateral displacement, scaled by background depth.
          vec3 ray=-normalize(vViewPosition);
          vec3 inside=refract(ray,normal,1./ior);
          vec3 travel=inside*paneThickness/max(.1,-dot(inside,normal));
          vec2 size=vec2(textureSize(behind,0));
          vec2 uv=gl_FragCoord.xy/size;
          vec4 base=texture2D(behind,uv);
          vec2 shift=(travel.xy-ray.xy*travel.z/ray.z)*focal/max(.1,base.a);
          shift*=min(1.,5./max(.001,length(shift)));
          vec2 at=uv+shift/size;
          vec4 sampleBehind=texture2D(behind,at);
          float gap=min(base.a,sampleBehind.a)-vViewPosition.z;
          float valid=smoothstep(.002,.022,gap);
          valid*=smoothstep(0.,2.,min(min(at.x,1.-at.x)*size.x,min(at.y,1.-at.y)*size.y));
          outgoingLight+=transmitted*valid*(sampleBehind.rgb-base.rgb);
        }
      `
          : ''
      }
      gl_FragColor=vec4(outgoingLight,1.-transmitted);
    `,
      )
  }
  return mat
}
