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
      // Slightly prefilter thin reflected strips on curved side glass.
      // This only changes the reflection lookup, never the cabin sample.
      if (windshield)
        s.fragmentShader = s.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          `
          #include <roughnessmap_fragment>
          float lateral=abs(inverseTransformDirection(normalize(vNormal),viewMatrix).x);
          roughnessFactor=max(roughnessFactor,.068*smoothstep(.64,.94,lateral));
        `,
        )
    }
    s.uniforms.through = { value: transmittance }
    s.fragmentShader =
      'uniform float through;\n' +
      s.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      float f0=pow((ior-1.)/(ior+1.),2.);
      float facing=clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.);
      float fresnel=mix(f0,1.,pow(1.-facing,5.));
      float coating=specularIntensity;
      float profile=1.;
      ${
        windshield
          ? `
        // Some models merge all cabin panes. Estimate their profiles from
        // the normal rather than relying on separate material names.
        vec3 axis=abs(inverseTransformDirection(normal,viewMatrix));
        float side=smoothstep(.55,.94,axis.x);
        float roof=smoothstep(.86,.995,axis.y);
        profile=mix(mix(.94,.8,side),1.12,roof);
        float finish=mix(.4,.85,side);
        coating*=mix(mix(finish,1.,roof),1.,pow(1.-facing,3.));
        outgoingLight*=coating/max(.001,specularIntensity);
      `
          : ''
      }
      float transmitted=through*(1.-coating*fresnel);
      ${
        thickness
          ? `
        float thicknessM=paneThickness*profile;
        vec3 ray=-normalize(vViewPosition);
        vec3 inside=refract(ray,normal,1./ior);
        float path=thicknessM/max(.1,-dot(inside,normal));

        // The preset specifies normal transmission through 5 mm. Keep a
        // neutral film component and attenuate the bulk by optical distance.
        float opticalDepth=path/.005;
        float bulk=pow(clamp(through,0.,1.),.35+.65*opticalDepth);
        transmitted=bulk*(1.-coating*fresnel);

        if(focal>0.){
          // A parallel-sided pane restores the incident direction at exit.
          // Project only the lateral displacement, scaled by background depth.
          vec3 travel=inside*path;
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
          // Apply absorption only to transmitted light. Surface reflections
          // never enter the glass and should retain the lamp colour.
          vec3 absorption=exp(-vec3(.066,.006,.023)*opticalDepth);
          vec3 background=mix(base.rgb,sampleBehind.rgb,valid);
          // Blend the common transmission using hardware alpha, then add
          // the channel differences from the saved linear HDR sample.
          outgoingLight+=transmitted*(absorption*background-absorption.r*base.rgb);
          transmitted*=absorption.r;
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
