// Combine the hall surface, projected shadows and filtered planar reflections in the same floor
// coordinate system.
import * as T from 'three'
import { skylight } from './projection.js'

// Linear base reflectance, shared by the visible slabs and the room probe.
export const floorAlbedo = {
  alpine: new T.Color(0.42, 0.444, 0.46),
  rotunda: new T.Color(0.41, 0.327, 0.246),
  garage: new T.Color(0.21, 0.224, 0.23),
  vector: new T.Color(0.036, 0.05, 0.078),
}

// Underground's floor image already contains direct illumination. Scale it
// identically in the camera and room probe before applying their contact masks.
export const garageFloorGain = `
  float garageFloorGain(float radius,float night){
    return mix(.8,.16,night)*(1.-.96*smoothstep(5.,11.,radius));
  }
`

// Use the GGX material's normal, roughness and Fresnel response, substituting
// the live reflected view for the distant specular environment on the floor.
export function hallFloor(maps, uniforms, shadows, space, contact, cast, baked) {
  const polished = space === 'vector'
  const mat = new T.MeshPhysicalMaterial({
    ...maps,
    roughness: polished ? 0.235 : 0.39,
    metalness: 0,
  })
  const count = uniforms.headlamps.value.length
  if (count) mat.defines.HEADLAMP_COUNT = count
  if (space === 'rotunda') mat.defines.OAK_ROTUNDA = 1
  if (baked) mat.defines.GARAGE_FLOOR = 1
  if (shadows) mat.defines.ALPINE_PIERS = 1
  mat.normalScale.setScalar(polished ? 0.04 : shadows ? 0.2 : 0.12)
  mat.onBeforeCompile = (s) => {
    if (baked) s.uniforms.bakedFloor = { value: baked }
    s.uniforms.floorAlbedo = { value: floorAlbedo[space] }
    s.uniforms.bodyMask = { value: contact.texture }
    if (shadows) {
      s.uniforms.castMask = { value: cast.texture }
      s.uniforms.pierMask = { value: shadows.texture }
      s.uniforms.sunSlope = { value: shadows.sun }
      s.uniforms.maskSpan = { value: shadows.span }
    }
    for (const k of [
      'headlamps',
      'lampsOn',
      'carSize',
      'rearAxle',
      'tDiffuse',
      'textureMatrix',
      'strength',
      'dark',
      'sunlight',
    ])
      s.uniforms[k] = uniforms[k]
    s.vertexShader =
      'varying vec3 world;varying vec4 mirrorUV;uniform mat4 textureMatrix;\n' +
      s.vertexShader
        .replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        world=(modelMatrix*vec4(position,1.)).xyz;
        mirrorUV=textureMatrix*vec4(position,1.);
      `,
        )
        .replace(
          '#include <uv_vertex>',
          `
        #include <uv_vertex>
        vMapUv=vNormalMapUv=vRoughnessMapUv=vAoMapUv=vMetalnessMapUv=position.xy/3.6;
      `,
        )
    s.fragmentShader =
      `
      varying vec3 world;varying vec4 mirrorUV;
      uniform sampler2D tDiffuse,bodyMask;
      uniform vec3 floorAlbedo;
      #ifdef GARAGE_FLOOR
        uniform sampler2D bakedFloor;
        ${garageFloorGain}
      #endif
      #ifdef ALPINE_PIERS
        uniform sampler2D pierMask,castMask;
        uniform vec2 sunSlope;
        ${skylight}
        uniform float maskSpan;
      #endif
      #ifdef HEADLAMP_COUNT
        struct Projector { vec3 origin; float width; float power; };
        uniform Projector headlamps[HEADLAMP_COUNT];
        uniform bool lampsOn;
        // Angular low-beam distribution on the actual floor. A broad skirt
        // surrounds the narrower hot spot. The lens cuts off steep rays.
        float beam(Projector lamp, float side, vec3 n) {
          vec3 d=world-lamp.origin*vec3(side,1.,1.);
          float forward=max(.01,d.z);
          vec2 slope=vec2(d.x*side,-d.y)/forward;
          float lateral=(slope.x-.045)/lamp.width;
          float core=exp(-1.9*lateral*lateral);
          float skirt=exp(-.46*lateral*lateral);
          float vertical=1.-smoothstep(.08,.54,slope.y);
          float pattern=vertical*(core*vertical+.15*skirt);
          float incidence=max(0.,dot(n,-normalize(d)));
          return lamp.power*pattern*incidence/max(.25,dot(d,d));
        }
      #endif
      uniform vec4 carSize;
      uniform float rearAxle,strength,dark;
    ` + s.fragmentShader
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        vec2 p=abs(world.xz);
        vec2 wheel=vec2(carSize.z,world.z<0.?rearAxle:carSize.w);
        float tire=length((p-wheel)*vec2(1.,.89));
        float contact=exp(-18.*max(0.,tire-.11));
        vec2 uvCar=world.xz*.125+.5;
        float nearBody=textureLod(bodyMask,uvCar,3.2).r;
        float broad=textureLod(bodyMask,uvCar,5.35).r;
        float bodyLight=1.-.59*nearBody-.37*broad;
        #ifdef ALPINE_PIERS
          // Skylight bounced off the pale slabs lifts the deepest shade
          // from 4% to 15%. Keep the tire contact and outer falloff intact.
          bodyLight+=.11*nearBody*broad;
        #endif
        float occlusion=bodyLight*(1.-contact);
        float radius=length(world.xz);
        vec2 slab=world.xz/1.8;
        #ifndef ALPINE_PIERS
          vec2 joint=abs(fract(slab+.5)-.5)/max(fwidth(slab),vec2(.00001));
          float seam=1.-smoothstep(0.,1.,min(joint.x,joint.y));
        #endif
        float shade=1.;
        vec3 tile;
        #ifdef GARAGE_FLOOR
          vec2 sheet=world.xz*vec2(1.,-1.)/16.484+.5;
          tile=texture2D(bakedFloor,1.-abs(mod(sheet,2.)-1.)).rgb;
          shade=garageFloorGain(radius,dark);
        #elif defined(ALPINE_PIERS)
          // Integrate a 5 mm joint over the pixel footprint. A grazing view
          // can cover considerably more floor in one direction than the other.
          vec2 offset=(fract(slab+.5)-.5)*1.8;
          vec2 pixel=max(fwidth(world.xz),vec2(.00001));
          vec2 coverage=clamp((.0025+.5*pixel-abs(offset))/pixel,vec2(0.),min(vec2(1.),.005/pixel));
          float seam=max(coverage.x,coverage.y);
          // Reuse the scan at a finer scale for aggregate. Suppress the
          // broad stains and fade out the relief before it becomes subpixel.
          vec2 fineUV=vMapUv*4.3+vec2(.21,.47);
          float detail=1.-smoothstep(.002,.012,max(pixel.x,pixel.y));
          float fine=texture2D(map,fineUV).r;
          float mean=texture2D(map,fineUV,2.5).r;
          float grain=clamp((fine-mean)/max(mean,.04),-.5,.4)*detail;
          // Project the skylight grid across pale stone slabs.
          float sun=roofLight(world,sunSlope);
          vec2 pierMasks=texture2D(pierMask,world.xz/maskSpan+.5).rg;
          vec2 pier=vec2(max(p.x,p.y)-8.4,min(p.x,p.y));
          pier.y-=5.4*step(2.7,pier.y);
          float gap=length(max(abs(pier)-vec2(.345,.32),0.));
          float pierShadow=mix(pierMasks.r,pierMasks.g,smoothstep(0.,2.4,gap));
          float baseAO=1.-.62*exp(-12.*gap)-.31*exp(-2.8*gap);
          shade=mix(.49+(.14+.35*sun)*(1.-pierShadow),.855,dark)*baseAO;
          float carShadow=mix(textureLod(castMask,uvCar,3.).r,textureLod(castMask,uvCar,4.65).r,.55);
          shade*=1.-carShadow*(.31+.22*sun)*(1.-dark);
          shade*=.82+.18*smoothstep(.0,.85,10.75-max(p.x,p.y));
          // Clear sun is added on top of the skylight, with a crisper car shadow.
          float carSun=mix(textureLod(castMask,uvCar,1.2).r,textureLod(castMask,uvCar,2.6).r,.4);
          // Keep the contact line tight even where the blurred pier mask leaks sun.
          float contactSun=1.-.9*exp(-gap*45.);
          vec3 sunbeam=sunColor*.95*sunlight*sun*(1.-pierMasks.r)*(1.-carSun)*contactSun;
          // Joints lie on integer grid lines. Keep one tint between them.
          vec2 slabId=floor(slab);
          float tint=fract(sin(dot(slabId,vec2(37.3,9.2)))*437.5);
          tile=floorAlbedo*(.95+.08*tint)*(1.-.32*seam)*(1.+.26*grain);
          tile*=mix(vec3(.94,.97,1.),vec3(1.04,1.01,.96),sun*(1.-dark)*(1.-pierShadow));
          tile*=(1.+sunbeam/max(shade,.05))*mix(vec3(1.),vec3(1.03,.98,.88),sunlight);
        #elif defined(OAK_ROTUNDA)
          float a=atan(world.z,world.x);
          float pier=length(vec2(radius-8.25,8.25*sin(6.*a+1.5708)/6.));
          shade=(.48+.78*(1.-smoothstep(2.8,4.8,radius)))*(1.-.68*exp(-2.6*pier));
          tile=floorAlbedo*(1.-.085*seam);
          float inlay=min(abs(radius-3.6),abs(radius-3.67));
          float width=max(.004,.5*fwidth(radius));
          float coverage=clamp((.01+width-inlay)/(2.*width),0.,min(1.,.01/width));
          tile=mix(tile,vec3(.32,.145,.035),coverage);
        #else
          tile=floorAlbedo*(1.-.39*seam);
          shade=.46+.5*exp(-.09*radius*radius)+.24*pow(.5+.5*cos(world.z*2.464),6.);
          vec2 foot=abs(vec2(p.x-7.02,mod(world.z+1.275,2.55)-1.275));
          shade*=1.-.86*exp(-13.*length(max(foot-vec2(.345,.28),0.)));
          tile+=vec3(.65,.11,.036)*(1.-smoothstep(.008,.026,abs(p.x-3.7)));
        #endif
        float patina=dot(diffuseColor.rgb,vec3(.18,.75,.07));
        diffuseColor.rgb=tile*clamp(.72+patina*5.,.75,1.25);
      `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `
        #include <roughnessmap_fragment>
        #ifdef GARAGE_FLOOR
          roughnessFactor=clamp(.24+.38*patina+.2*tile.g,.2,.55);
        #elif defined(ALPINE_PIERS)
          roughnessFactor=clamp(.94*roughnessFactor+.04*(tint-.5)-.12*grain,.23,.4);
          roughnessFactor=mix(roughnessFactor,.65,seam);
        #endif
      `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
        #include <normal_fragment_maps>
        #ifdef ALPINE_PIERS
          // Slope both lips towards the joint. Floor UV +Y points along -Z.
          vec2 lip=sign(offset)*smoothstep(vec2(.001),vec2(.003),abs(offset))
            *(1.-smoothstep(vec2(.003),vec2(.007),abs(offset)));
          vec2 grit=texture2D(normalMap,fineUV).xy*2.-1.;
          vec2 slope=grit*.34+lip*vec2(-.13,.13);
          normal=normalize(normal+tbn*vec3(slope*detail,0.));
        #endif
      `,
      )
      .replace(
        '#include <lights_fragment_maps>',
        `
        #include <lights_fragment_maps>
        #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
          vec2 st=mirrorUV.xy/mirrorUV.w;
          vec3 ripple=inverseTransformDirection(normal,viewMatrix);
          vec2 resolution=vec2(textureSize(tDiffuse,0));
          float grazing=1.-clamp(normalize(cameraPosition-world).y,0.,1.);
          #ifdef ALPINE_PIERS
            float spread=.18;
          #elif defined(OAK_ROTUNDA)
            float spread=.24;
          #else
            float spread=0.;
          #endif
          float lod=material.roughness*9.+1.45*(1.-occlusion);
          // Size the filter in angular units so a change in device pixel
          // ratio doesn't change the apparent finish of the slabs.
          float level=clamp(lod+spread*smoothstep(.55,1.,occlusion)
            +log2(resolution.y/450.),.25,6.);
          st+=ripple.xz*.009;
          vec2 stepUV=exp2(level)*vec2(.43,.42+.22*grazing)/resolution;
          vec3 localLight=vec3(0.);
          for(int x=-1;x<=1;x+=2)for(int y=-1;y<=1;y+=2){
            localLight+=.25*textureLod(tDiffuse,st+vec2(x,y)*stepUV,level).rgb;
          }
          // Compress the brightest lamps uniformly to retain their hue.
          float peak=max(localLight.r,max(localLight.g,localLight.b));
          radiance=localLight*(strength*.84)/(1.+.28*max(0.,peak-1.));
        #endif
      `,
      )
      .replace(
        '#include <aomap_fragment>',
        `
        #include <aomap_fragment>
        #ifdef GARAGE_FLOOR
          reflectedLight.indirectDiffuse=tile*shade*occlusion;
        #else
          reflectedLight.indirectDiffuse*=shade*occlusion;
        #endif
        #ifdef HEADLAMP_COUNT
          if(lampsOn && world.z>2.){
            vec3 nFloor=inverseTransformDirection(normal,viewMatrix);
            float irradiance=0.;
            for(int i=0;i<HEADLAMP_COUNT;i++){
              irradiance+=beam(headlamps[i],1.,nFloor)+beam(headlamps[i],-1.,nFloor);
            }
            reflectedLight.directDiffuse+=vec3(.81,.91,1.)*diffuseColor.rgb*irradiance*58.*occlusion;
          }
        #endif
        reflectedLight.indirectSpecular*=smoothstep(.0,.6,occlusion);
      `,
      )
  }
  return mat
}
