// Apply paint, baked occlusion and environment corrections to Three.js shader chunks. Recheck
// insertion points when upgrading Three.js.
import { finishShader } from './finishes.js'
import * as T from 'three'

export function metallicPaint(mat, height) {
  mat.defines.SHOWROOM_PAINT = 1
  mat.clearcoatRoughness = 0.064
  mat.onBeforeCompile = (s) => {
    s.uniforms.carHeight = { value: height }
    // Keep the weave's relative contrast around the selected body colour.
    if (mat.defines.CARBON_WEAVE)
      s.fragmentShader = s.fragmentShader.replace(
        '#include <map_fragment>',
        `
      float weave=texture2D(map,vMapUv).r;
      diffuseColor.rgb*=clamp(.65+weave*18.,.65,1.6);
    `,
      )
    s.vertexShader =
      `
      varying vec3 paintPoint;
      #ifdef PANEL_BEVEL
        attribute vec4 panelEdge;
        varying vec4 crease;
      #endif
    ` +
      s.vertexShader.replace(
        '#include <project_vertex>',
        `
      #ifdef PANEL_BEVEL
        crease=vec4(normalMatrix*panelEdge.xyz/max(length(normalMatrix*normal),.00001),panelEdge.w);
      #endif
      paintPoint=(modelMatrix*vec4(transformed,1.)).xyz;
      #include <project_vertex>
    `,
      )
    s.fragmentShader =
      `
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
    ` +
      s.fragmentShader
        .replace(
          '#include <normal_fragment_maps>',
          `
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
        #ifdef SMOOTH_PANEL
          grain*=.44;
        #endif
        float sampleSize=length(fwidth(paintPoint));
        float fade=1.-smoothstep(.00045,.003,sampleSize);
        float grazing=1.-saturate(dot(normal,normalize(vViewPosition)));
        // A longer path through tinted binder darkens the base at grazing angles.
        diffuseColor.rgb*=mix(vec3(1.),pow(max(diffuseColor.rgb,vec3(.001)),vec3(.18)),grazing*grazing);
      `,
        )
        .replace(
          '#include <clearcoat_normal_fragment_maps>',
          `
        #include <clearcoat_normal_fragment_maps>
        #ifdef USE_CLEARCOAT
          float peelFade=1.-smoothstep(.001,.011,sampleSize);
          vec3 peel=peelNoise(paintPoint*385.);
          #ifdef SMOOTH_PANEL
            peel*=.38;
          #endif
          clearcoatNormal=normalize(clearcoatNormal+bevel+.003*peel*peelFade);
        #endif
      `,
        )
        .replace(
          '#include <lights_physical_fragment>',
          `
        #include <lights_physical_fragment>
        vec3 f0=material.specularColorBlended;
        material.specularF90=.12+.78*max(f0.r,max(f0.g,f0.b));
        material.roughness+=.025*(1.-fade);
      `,
        )
        .replace(
          '#include <aomap_fragment>',
          `
        #include <aomap_fragment>
        float heightLight=mix(.64,1.,smoothstep(0.,.58,paintPoint.y/carHeight));
        reflectedLight.indirectDiffuse*=heightLight;
        reflectedLight.indirectSpecular*=heightLight;
      `,
        )
  }
}

export function applyBake(root, bytes, strength) {
  // tools/bake.mjs writes one normalized byte per vertex in traversal order.
  // Transparent meshes still consume their bytes even though they skip shading.
  let offset = 0
  const materials = new Set()
  root.traverse((node) => {
    if (!node.isMesh) return
    const count = node.geometry.attributes.position.count
    node.geometry.setAttribute(
      'studioAO',
      new T.BufferAttribute(bytes.subarray(offset, offset + count), 1, true),
    )
    offset += count
    for (const m of [node.material].flat())
      if (m.isMeshStandardMaterial && !m.transparent) materials.add(m)
  })
  if (offset !== bytes.length) throw Error('Vehicle AO does not match the loaded mesh')
  for (const mat of materials) {
    const compile = mat.onBeforeCompile
    mat.defines.STUDIO_AO = 1
    mat.onBeforeCompile = function (s, renderer) {
      compile.call(this, s, renderer)
      s.uniforms.bakeAmount = strength
      s.vertexShader =
        'attribute float studioAO; varying float visibility;\n' +
        s.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvisibility=studioAO;',
        )
      s.fragmentShader =
        'varying float visibility; uniform float bakeAmount;\n' +
        s.fragmentShader.replace(
          '#include <aomap_fragment>',
          `
          #include <aomap_fragment>
          float cavity=mix(1.,mix(.12,1.,visibility),bakeAmount);
          reflectedLight.indirectDiffuse*=cavity;
          reflectedLight.indirectSpecular*=cavity;
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect*=cavity;
          #endif
        `,
        )
    }
  }
}

export function studioReflections(car) {
  // Several meshes can share one material. Wrap its existing compile hook once
  // so the paint and AO patches survive the environment shader changes.
  const seen = new Set()
  car.traverse(({ material }) => {
    for (const mat of [material].flat()) apply(mat)
  })
  function apply(mat) {
    if (!mat?.isMeshStandardMaterial || seen.has(mat)) return
    seen.add(mat)
    const compile = mat.onBeforeCompile
    mat.onBeforeCompile = function (s, renderer) {
      compile.call(this, s, renderer)
      finishShader(s, mat.defines)
      if (mat.defines.GARAGE_PROBE) {
        // Intersect the reflected ray with the lamp plane or enclosing walls
        // before looking back from the probe at (0,1,0).
        s.vertexShader =
          'varying vec3 garagePoint;\n' +
          s.vertexShader.replace(
            '#include <project_vertex>',
            `
          garagePoint=(modelMatrix*vec4(transformed,1.)).xyz;
          #include <project_vertex>
        `,
          )
        const chunk = T.ShaderChunk.envmap_physical_pars_fragment.replace(
          'envMapRotation * reflectVec',
          `envMapRotation * garageRay(reflectVec,roughness)`,
        )
        s.fragmentShader = s.fragmentShader.replace(
          '#include <envmap_physical_pars_fragment>',
          `
          varying vec3 garagePoint;
          vec3 garageRay(vec3 ray,float rough){
            vec3 bounds=mix(vec3(-18.5,0.,-8.93),vec3(13.5,3.02,27.),step(vec3(0.),ray));
            vec3 hit=abs(bounds-garagePoint)/max(abs(ray),vec3(.0001));
            vec3 local=garagePoint+ray*min(hit.x,min(hit.y,hit.z))-vec3(0.,1.,0.);
            return mix(normalize(local),ray,smoothstep(.15,.6,rough));
          }
          ${chunk}
        `,
        )
      }
      s.fragmentShader = s.fragmentShader.replace(
        '#include <lights_fragment_maps>',
        `
        #include <lights_fragment_maps>
        #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
          #ifdef SHOWROOM_PAINT
            // Blend oriented flakes into the pigment's broader reflection.
            // Both lobes see the same light flags, under an independent clear coat.
            float facing=saturate(dot(geometryViewDir,normal));
            vec3 flakeNormal=normalize(normal+grain*.16*fade);
            float width=mix(.19,.115,fade);
            vec3 flakes=getIBLRadiance(geometryViewDir,flakeNormal,width);
            float weight=metalnessFactor*mix(.09,.34,smoothstep(.04,.72,facing));
            radiance=mix(radiance,flakes,weight);
          #endif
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
      `,
      )
    }
  }
}
