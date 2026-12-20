import * as T from 'three'

// Use the GGX material's normal, roughness and Fresnel response, substituting
// the live reflected view for the distant specular environment on the floor.
export function hallFloor(maps,uniforms){
  const mat=new T.MeshPhysicalMaterial({...maps,roughness:.39,metalness:0})
  mat.normalScale.setScalar(.12)
  mat.onBeforeCompile=s=>{
    for(const k of ['carSize','rearAxle','tDiffuse','textureMatrix','hall','strength','dark'])s.uniforms[k]=uniforms[k]
    s.vertexShader='varying vec3 world;varying vec4 mirrorUV;uniform mat4 textureMatrix;\n'+s.vertexShader
      .replace('#include <begin_vertex>',`
        #include <begin_vertex>
        world=(modelMatrix*vec4(position,1.)).xyz;
        mirrorUV=textureMatrix*vec4(position,1.);
      `).replace('#include <uv_vertex>',`
        #include <uv_vertex>
        vMapUv=vNormalMapUv=vRoughnessMapUv=vAoMapUv=vMetalnessMapUv=position.xy/3.6;
      `)
    s.fragmentShader=`
      varying vec3 world;varying vec4 mirrorUV;
      uniform sampler2D tDiffuse;
      uniform vec4 carSize;
      uniform float rearAxle,hall,strength,dark;
    `+s.fragmentShader
    s.fragmentShader=s.fragmentShader.replace('#include <map_fragment>',`
        #include <map_fragment>
        vec2 p=abs(world.xz);
        vec2 wheel=vec2(carSize.z,world.z<0.?rearAxle:carSize.w);
        float tire=length((p-wheel)*vec2(1.,.89));
        float contact=exp(-18.*max(0.,tire-.11));
        float distanceToCar=length(max(p-carSize.xy,0.));
        float occlusion=(1.-.94*exp(-distanceToCar*distanceToCar*3.8))*(1.-contact);
        float radius=length(world.xz);
        vec2 slab=world.xz/1.8;
        vec2 joint=abs(fract(slab+.5)-.5)/max(fwidth(slab),vec2(.00001));
        float seam=1.-smoothstep(0.,1.,min(joint.x,joint.y));
        float shade=1.;
        vec3 tile;
        if(hall<1.5){
          // Project the skylight grid across pale stone slabs.
          vec2 sunSlope=vec2(-1.23,.37);
          vec2 mask=abs(fract((world.xz+4.78*sunSlope)/1.8+.5)-.5);
          float sun=smoothstep(.025,.12,min(mask.x,mask.y));
          vec2 pier=vec2(max(p.x,p.y)-8.4,mod(min(p.x,p.y)+2.7,5.4)-2.7);
          shade=(.73+.25*mix(sun,.5,dark))*(1.-.87*exp(-2.6*length(pier)));
          vec2 shadeUV=world.xz+sunSlope;
          float carSilhouette=length(max(abs(shadeUV)-carSize.xy,0.));
          shade*=mix(.61+.39*smoothstep(.08,.81,carSilhouette),1.,dark);
          shade*=.82+.18*smoothstep(.0,.85,10.75-max(p.x,p.y));
          tile=vec3(.42,.444,.46)*(1.-.19*seam);
        }else if(hall<2.5){
          float a=atan(world.z,world.x);
          float pier=length(vec2(radius-8.25,8.25*sin(6.*a+1.5708)/6.));
          shade=(.48+.78*(1.-smoothstep(2.8,4.8,radius)))*(1.-.68*exp(-2.6*pier));
          tile=vec3(.41,.327,.246)*(1.-.085*seam);
          float inlay=min(abs(radius-3.6),abs(radius-3.67));
          tile=mix(tile,vec3(.32,.145,.035),1.-smoothstep(.006,.014,inlay));
        }else{
          tile=vec3(.036,.05,.078)*(1.-.39*seam);
          shade=.46+.5*exp(-.09*radius*radius)+.24*pow(.5+.5*cos(world.z*2.464),6.);
          tile+=vec3(.65,.11,.036)*(1.-smoothstep(.008,.026,abs(p.x-3.7)));
        }

        float patina=dot(diffuseColor.rgb,vec3(.18,.75,.07));
        diffuseColor.rgb=tile*clamp(.72+patina*5.,.75,1.25);
      `).replace('#include <lights_fragment_maps>',`
        #include <lights_fragment_maps>
        #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
          vec2 st=mirrorUV.xy/mirrorUV.w;
          vec3 ripple=inverseTransformDirection(normal,viewMatrix);
          float lod=clamp(material.roughness*10.+1.65*(1.-occlusion),.7,5.);
          st+=ripple.xz*.015;
          vec3 localLight;
          if(hall<1.5){
            // Filter overlapping footprints instead of letting a single coarse
            // mip texel carry an entire bright section of the skylight.
            float level=lod+.85*smoothstep(.15,1.5,distanceToCar);
            vec2 stepUV=exp2(level)*.5/vec2(textureSize(tDiffuse,0));
            localLight=vec3(0.);
            for(int x=-1;x<=1;x+=2)for(int y=-1;y<=1;y+=2){
              localLight+=.25*textureLod(tDiffuse,st+vec2(x,y)*stepUV,level).rgb;
            }
          }else{
            localLight=textureLod(tDiffuse,st,lod).rgb;
          }
          radiance=min(localLight,vec3(2.5))*strength*.84;
        #endif
      `).replace('#include <aomap_fragment>',`
        #include <aomap_fragment>
        reflectedLight.indirectDiffuse*=shade*occlusion;
        reflectedLight.indirectSpecular*=smoothstep(.0,.6,occlusion);
      `)
  }
  return mat
}
