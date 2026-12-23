// Apply paint, baked occlusion and environment corrections to Three.js shader chunks. Recheck
// insertion points when upgrading Three.js.
import { installSelfShadow } from '../lighting/self-shadow.js'
import { installProjection } from '../lighting/projection.js'
import { finishShader } from './finishes.js'
import * as T from 'three'

export function metallicPaint(mat, height, flakeDensity = 0, sideFill = 0) {
  mat.defines.SHOWROOM_PAINT = 1
  const paint = (mat.userData.paint = { neutralSky: { value: 0 }, crispLamps: { value: 0 } })
  if (mat.defines.FINE_FLAKES) paint.flakeResponse = { value: new T.Vector2() }
  mat.clearcoatRoughness = 0.064 + 0.027 * flakeDensity
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, paint)
    s.uniforms.sideFill = { value: sideFill }
    s.uniforms.flakeDensity = { value: flakeDensity }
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
      uniform float carHeight,flakeDensity,sideFill,neutralSky,crispLamps;
      #ifdef FINE_FLAKES
        uniform vec2 flakeResponse; // grain strength, pearl layer
      #endif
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
        // Keep flake orientations fixed to the body as the camera orbits.
        // Grain and peel are sampled in metres, but the BRDF uses view space.
        float sampleSize=length(fwidth(paintPoint));
        #ifdef FINE_FLAKES
        // Two fixed scales represent groups of unresolved flakes. Filter the
        // fine variation first, without enlarging the grains at a distance.
        float groupBlend=smoothstep(.00035,.0024,sampleSize);
        vec3 pearlGrain=mix(peelNoise(paintPoint*1650.),
          peelNoise(paintPoint*610.),groupBlend);
        vec3 grain=mat3(viewMatrix)*pearlGrain;
        float grainFade=flakeResponse.x*inversesqrt(1.+pow(sampleSize*285.,2.));
        #else
        // Coarser metallic finishes keep visible grain at showroom distances.
        float octave=max(0.,log2(max(sampleSize,1.e-6)*2400.));
        float cells=2400.*exp2(-floor(octave));
        vec3 grain=mat3(viewMatrix)*mix(
          paintNoise(floor(paintPoint*cells)),
          paintNoise(floor(paintPoint*cells*.5)),fract(octave));
        float grainFade=1.-.6*smoothstep(1.,4.5,octave);
        #endif
        float fade=1.-smoothstep(.0003,.00165,sampleSize);
        // Dense flakes screen the diffuse base and redirect more light
        // into a broad metallic reflection underneath the clear varnish.
        float loading=flakeDensity*metalnessFactor;
        metalnessFactor+=.48*loading*(1.-metalnessFactor);
        float grazing=1.-saturate(dot(normal,normalize(vViewPosition)));
        // A longer path through tinted binder darkens the base at grazing angles.
        #ifndef CARBON_WEAVE
          float path=1.-sqrt(1.-.44*grazing*(2.-grazing));
          vec3 pigment=max(diffuseColor.rgb,vec3(.002));
          diffuseColor.rgb*=pow(pigment,vec3(path*(.38+.48*metalnessFactor)));
          diffuseColor.rgb*=1.-.21*metalnessFactor*grazing;
        #endif
      `,
        )
        .replace(
          '#include <clearcoat_normal_fragment_maps>',
          `
        #include <clearcoat_normal_fragment_maps>
        #ifdef USE_CLEARCOAT
          float peelFade=1.-smoothstep(.001,.006,sampleSize);
          vec3 peel=mat3(viewMatrix)*peelNoise(paintPoint*385.);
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
        // Aluminium flakes return some neutral light through the pigment.
        // Preserve luminance and leave the clearcoat and nonmetallic paint alone.
        // Blend in square-root space so warm colours keep their hue.
        const vec3 weights=vec3(.2126,.7152,.0722);
        float energy=dot(diffuseColor.rgb,weights);
        vec3 tint=mix(sqrt(diffuseColor.rgb),vec3(sqrt(energy)),.28*metalnessFactor);
        diffuseColor.rgb=tint*tint*(energy/max(dot(tint*tint,weights),1.e-7));
        #include <lights_physical_fragment>
        vec3 f0=material.specularColorBlended;
        material.specularF90=.12+.78*max(f0.r,max(f0.g,f0.b));
        material.roughness+=.025*(1.-fade)+.08*loading;
      `,
        )
        .replace(
          '#include <aomap_fragment>',
          `
        #include <aomap_fragment>
        // Side fill stands in for the glass walls, so it needs daylight.
        float openFill=dot(daylightSlope,daylightSlope)>0.?sideFill:0.;
        float heightLight=mix(mix(.64,1.,openFill),1.,smoothstep(0.,.58,paintPoint.y/carHeight));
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
      installProjection(s, car)
      if (!mat.transparent || mat.defines.SHADOW_DECAL) installSelfShadow(s, car)
      s.fragmentShader = s.fragmentShader.replace(
        '#include <lights_fragment_maps>',
        `
        #include <lights_fragment_maps>
        #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
          #ifdef SHOWROOM_PAINT
            // Blend oriented flakes into the pigment's broader reflection.
            // Both lobes sample the same room beneath an independent clear coat.
            float facing=saturate(dot(geometryViewDir,normal));
            #ifndef CARBON_WEAVE
              vec3 flakeNormal=normalize(normal+grain*.07*grainFade);
              float width=mix(.23,.135,fade)-.055*loading*(1.-fade);
              vec3 flakes=getIBLRadiance(geometryViewDir,flakeNormal,width);
              float weight=metalnessFactor*mix(.055,.46,smoothstep(.18,.93,facing));
              // Keep the broad base dominant at grazing angles. Tilted flakes
              // catch a tighter image of the softboxes on face-on panels.
              weight=mix(weight,.68*mix(.26,1.,facing),loading);
              #ifdef FINE_FLAKES
                // Pearl white has a weak dielectric sheen even at low metalness.
                weight=max(weight,.09*flakeResponse.y*smoothstep(.1,.75,facing));
              #endif
              radiance=mix(radiance,flakes,weight);
              // Return a small neutral component from exposed aluminium flakes.
              // Only bright incident light can lift the pigment toward silver.
              float glint=dot(flakes,vec3(.2126,.7152,.0722));
              float silver=loading*weight*smoothstep(.4,2.4,glint)*(1.-.8*fade);
              material.diffuseColor=mix(material.diffuseColor,vec3(.65),.38*silver);
              iblIrradiance*=1.-.10*loading;
            #endif
            #ifdef USE_CLEARCOAT
              // Share the existing coat energy between a sharp reflection
              // and a faint broader halo from microscopic surface texture.
              float hazeWidth=min(1.,material.clearcoatRoughness+.13);
              vec3 haze=getIBLRadiance(geometryViewDir,geometryClearcoatNormal,hazeWidth);
              float hazeWeight=(.17+.22*loading)*(1.-.58*facing);
              if(lampPeak>1.){
                // Tubes are captured far brighter than they look so they can
                // light the body. A mirror image at that level burns into
                // milky patches, so roll it off and drop the halo.
                float lamp=dot(clearcoatRadiance,vec3(.2126,.7152,.0722));
                float over=max(0.,lamp-1.);
                float seen=min(lamp,1.)+over/(1.+over/(lampPeak-1.));
                clearcoatRadiance*=mix(1.,seen/max(lamp,.0001),crispLamps);
                hazeWeight*=1.-crispLamps;
                vec3 lit=max(shGetIrradianceAt(inverseTransformDirection(normal,viewMatrix),ambience),0.)*ambienceGain;
                iblIrradiance=mix(iblIrradiance,lit,crispLamps);
              }
              clearcoatRadiance=mix(clearcoatRadiance,haze,hazeWeight);
            #endif
          #endif
          #ifdef SHOWROOM_PAINT
            // Each flake leans toward or away from the light above the camera.
            // Vary the paint's own colour around its average, under a clean coat.
            // Whites show the same variation more, so give them less.
            float white=smoothstep(.45,.8,min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b)));
            float lean=dot(grain,vec3(.45,.75,.48));
            #ifdef FINE_FLAKES
            // Diffuse light reveals fine grain. Only a few orientations
            // catch a bright source as the viewing direction changes.
            float alignment=dot(grain,reflect(-geometryViewDir,normal));
            float sheen=smoothstep(.24,.47,alignment)*grainFade*flakeResponse.y;
            float incident=smoothstep(.16,1.4,glint);
            float pearlKey=0.;
            if(dot(daylightSlope,daylightSlope)>0.){
              vec3 L=normalize(vec3(daylightSlope.x,1.,daylightSlope.y));
              pearlKey=max(0.,dot(inverseTransformDirection(normal,viewMatrix),L))
                *roofLight(roomPoint,daylightSlope);
            }
            iblIrradiance*=1.+.072*pearlGrain.z*grainFade;
            radiance+=vec3(1.,.98,.94)*sheen*(.45+1.6*incident+4.*pearlKey);
            #else
            float tone=max(.3,1.+lean*.55*grainFade*mix(.75,1.,metalnessFactor)
              *mix(.45,1.,facing)*(1.-.8*white));
            radiance*=tone;
            iblIrradiance*=tone;
            #endif
            // A photographer exposes and balances for a white car, so its shaded
            // sides stay white rather than turning the blue grey of the sky.
            float fill=dot(iblIrradiance,vec3(.2126,.7152,.0722));
            iblIrradiance=mix(iblIrradiance,vec3(fill),.42*white)*(1.+.45*white);
          #endif
          // Diffuse fill is fixed in world space. Reduce the lower
          // hemisphere where the chassis blocks light from the floor.
          vec3 worldN=inverseTransformDirection(normal,viewMatrix);
          float below=.62;
          #ifdef SHOWROOM_PAINT
            if(dot(daylightSlope,daylightSlope)>0.)below=mix(below,1.,sideFill);
          #endif
          iblIrradiance*=mix(below,1.,smoothstep(-.75,.42,worldN.y));
          #ifdef SHOWROOM_PAINT
            if(dot(daylightSlope,daylightSlope)>0.){
              vec3 sunDir=normalize(vec3(daylightSlope.x,1.,daylightSlope.y));
              float key=max(0.,dot(worldN,sunDir))*roofLight(roomPoint,daylightSlope);
              // The roof modulates broad pigment lighting. The coat already
              // reflects the beams in the captured environment.
              vec3 daylight=mix(vec3(.66,.69,.75),vec3(1.12,1.08,1.02),key);
              iblIrradiance*=daylight;
              radiance*=daylight;
              #ifdef USE_CLEARCOAT
                // A camera balanced for the car sees the overhead sky as
                // white. Leave coloured indoor lamps untouched.
                float sky=dot(clearcoatRadiance,vec3(.2126,.7152,.0722));
                clearcoatRadiance=mix(clearcoatRadiance,sky*vec3(1.06,1.,.9),neutralSky);
              #endif
              // The glass walls also light vertical panels from the side.
              iblIrradiance*=1.+sideFill*1.6*(1.-smoothstep(.1,.8,worldN.y));
            }
          #endif
        #endif
      `,
      )
    }
  }
}
