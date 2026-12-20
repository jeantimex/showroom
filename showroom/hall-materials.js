import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import * as T from 'three'

import {HDRLoader} from 'three/addons/loaders/HDRLoader.js'

const environments={alpine:'alps_field',rotunda:'wooden_lounge',vector:'parking_garage',garage:'parking_garage'}
const names={stone:'concrete_wall_008',wood:'white_oak_veneer',marble:'marble_01',metal:'metal_plate_02',floor:'smooth_concrete_floor'}

// Keep only one request per file, including during a rapid sequence of changes.
export function hallLibrary(base){
  const cache=new Map(),loader=new T.TextureLoader()
  let disposed=false
  function load(file){
    if(!cache.has(file)){
      if(file.endsWith('.glb')){
        const task=new GLTFLoader().loadAsync(base+file).then(({scene})=>{
          const assets=[]
          scene.traverse(mesh=>{
            if(!mesh.isMesh)return
            mesh.material.dispose()
            const g=mesh.geometry
            g.setAttribute('uv',new T.BufferAttribute(new Float32Array(g.attributes.position.count*2),2))
            projectUV(g,false)
            assets.push({name:mesh.name,geometry:g})
          })
          const result={assets,dispose(){assets.forEach(a=>a.geometry.dispose())}}
          if(disposed)result.dispose()
          else return result
        }).catch(error=>{cache.delete(file);throw error})
        cache.set(file,task)
        return task
      }
      const hdr=file.endsWith('.hdr')
      const task=(hdr?new HDRLoader():loader).loadAsync(base+file).then(texture=>{
        if(disposed){texture.dispose();return}
        texture.wrapS=T.RepeatWrapping
        if(hdr)texture.mapping=T.EquirectangularReflectionMapping
        else if(!file.endsWith('.webp'))texture.wrapT=T.RepeatWrapping
        if(file.startsWith('garage-'))texture.wrapS=texture.wrapT=T.ClampToEdgeWrapping
        if(file.startsWith('garage-')||file.includes('Diffuse')||file.endsWith('.webp'))texture.colorSpace=T.SRGBColorSpace
        texture.anisotropy=4
        return texture
      }).catch(error=>{cache.delete(file);throw error})
      cache.set(file,task)
    }
    return cache.get(file)
  }
  async function maps(key){
    const [map,normalMap,arm]=await Promise.all(['Diffuse','nor_gl','arm'].map(type=>load(names[key]+'_'+type+'.jpg')))
    return {map,normalMap,roughnessMap:arm,aoMap:arm,metalnessMap:arm}
  }
  return {
    async get(id){
      if(id==='studio')return
      const [floor,metal,stone,wood,sky,light,garage]=await Promise.all([
        maps('floor'),id!=='rotunda'&&maps('metal'),id!=='vector'&&maps(id==='rotunda'?'marble':'stone'),
        id==='rotunda'&&maps('wood'),id==='alpine'&&load('alps_field_8k.webp'),
        load(environments[id]+'_1k.hdr'),
        id==='garage'&&Promise.all(['garage.glb','garage-wall.jpg','garage-floor.jpg'].map(load))
      ])
      return {floor,metal,stone,wood,sky,light,garage}
    },
    dispose(){
      disposed=true
      for(const task of cache.values())task.then(t=>t?.dispose(),()=>{})
      cache.clear()
    }
  }
}

// Project UVs at metre scale before merging so a long beam doesn't stretch a texture.
export function projectUV(g,wood){
  const {position:p,normal:n,uv}=g.attributes
  const point=new T.Vector3(),N=new T.Vector3(),axis=new T.Vector3()
  for(let i=0;i<p.count;i++){
    point.fromBufferAttribute(p,i)
    N.fromBufferAttribute(n,i)
    if(Math.abs(N.y)>.8)uv.setXY(i,point.x/3,point.z/3)
    else{
      const u=g.type==='CylinderGeometry'?uv.getX(i)*2*Math.PI*g.parameters.radiusTop
        :point.dot(axis.set(N.z,0,-N.x).normalize())
      if(wood)uv.setXY(i,point.y/2.6,u/1.15)
      else uv.setXY(i,u/3,point.y/3)
    }
  }
}

export function surface(type,maps,night,probe,id){
  const finish=[
    {...maps.stone,roughness:.88,metalness:0},
    {...maps.wood,roughness:.77,metalness:0},
    {...maps.metal,roughness:.62,metalness:.86},
    {color:0,roughness:.28},
    {color:0,roughness:.025,ior:1.52},
    {...maps.metal,roughness:.84,metalness:.65}
  ][type]
  if(id==='rotunda'){
    if(type===0)Object.assign(finish,{roughness:.79,clearcoat:.16,clearcoatRoughness:.36})
    if(type===1)Object.assign(finish,{roughness:.86,clearcoat:.24,clearcoatRoughness:.31})
    if(type===2)Object.assign(finish,{roughness:.31,metalness:.92})
    if(type===3)Object.assign(finish,{color:0x80766c,roughness:.38})
  }
  const mat=new T.MeshPhysicalMaterial({side:T.DoubleSide,vertexColors:true,...finish})
  mat.normalScale.setScalar(id==='rotunda' ? .63 : type===0 ? .38 : .24)
  mat.customProgramCacheKey=()=>id+'-finish-'+type
  mat.onBeforeCompile=s=>{
    Object.assign(s.uniforms,{night,probe,sky:{value:maps.sky},sourceHDR:{value:maps.light}})
    s.vertexShader='varying vec3 point;\n'+s.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      point=position;
    `)
    s.fragmentShader='varying vec3 point;uniform float night,probe;uniform sampler2D sky,sourceHDR;\n'+s.fragmentShader
      .replace('#include <clipping_planes_fragment>',`
        #include <clipping_planes_fragment>
        vec3 eye=probe>.5?vec3(0,1,0):cameraPosition;
        if(eye.y>4.1 && point.y>3.6)discard;
        if(point.y<4.1 && dot(point.xz,eye.xz)>dot(point.xz,point.xz)*.91 && length(point.xz)>5.)discard;
      `)
    if(type===0 || type===1){
      const gain=id==='rotunda'?[1.65,1.23][type]:3.15
      s.fragmentShader=s.fragmentShader.replace('#include <map_fragment>',`
        #include <map_fragment>
        ${type===1?'diffuseColor.rgb*=pow(max(diffuseColor.g/.12,.08),.32);':''}
        diffuseColor.rgb=clamp(diffuseColor.rgb*${gain},vec3(.0),vec3(.87));
      `)
    }
    if(id==='rotunda' && type===2){
      // Fine circumferential brush marks fade when smaller than one pixel.
      s.fragmentShader=s.fragmentShader.replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        float grain=sin(point.y*1680.)*cos(point.y*463.);
        roughnessFactor+=.065*grain*(1.-smoothstep(.001,.005,fwidth(point.y)));
      `)
    }
    if(type===4){
      // A thin low-iron pane. Keep the GGX reflection from the room probe
      // and transmit the panoramic view using the world-space viewing ray.
      s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
        vec3 d=normalize(point-eye);
        bool roof=point.y>4.8;
        // Glazing shares one world-space panorama. The WebP keeps the top
        // three quarters of the HDR, including the zenith.
        vec2 uvHDR=vec2(atan(d.z,d.x)*.15915494+.146,
          min(.9999,asin(clamp(d.y,-1.,1.))*.31830989+.5235));
        vec3 landscape=texture2D(sky,vec2(uvHDR.x,(uvHDR.y-.25)/.75)).rgb;
        if(probe>.5){
          vec3 hdr=min(texture2D(sourceHDR,uvHDR).rgb,vec3(48.));
          if(roof){
            // Preserve the skylight's diffuse fill in the room capture.
            outgoingLight=mix(vec3(1.6,1.86,2.25)*mix(2.,.8,night),hdr*4.,.72*(1.-night));
            #include <opaque_fragment>
            return;
          }
          landscape=hdr*2.;
        }
        float f=.042+.958*pow(1.-abs(dot(normal,normalize(vViewPosition))),5.);
        float border=roof?1.:smoothstep(0.,.012,abs(fract((point.x+point.z)/1.8+.5)-.5));
        vec3 transmitted=landscape*vec3(.96,.99,1.)*mix(roof?1.86:1.24,.055,night);
        // Project the overhead grid onto the pane at its true reflection angle.
        vec3 r=reflect(d,inverseTransformDirection(normal,viewMatrix));
        vec2 hit=point.xz+r.xz*(4.57-point.y)/max(.001,r.y);
        vec2 cells=abs(fract(hit/1.8+.5)-.5);
        float grid=smoothstep(.036,.075,min(cells.x,cells.y));
        float ceiling=roof?0.:(1.-smoothstep(10.,10.8,max(abs(hit.x),abs(hit.y))))*smoothstep(.02,.18,r.y);
        outgoingLight=mix(outgoingLight,vec3(1.6,1.86,2.25)*f*grid*mix(1.,.4,night),ceiling*.68);
        outgoingLight=outgoingLight*.85+transmitted*(1.-f)*(.89+.11*border);
        #include <opaque_fragment>
      `)
    }else if(type===3){
      if(id==='rotunda'){
        // The 30 mm diffuser projects to less than one mirror pixel at grazing
        // angles. Spread its flux across a wider strip in the floor pass only.
        s.vertexShader=s.vertexShader.replace('point=position;',`
          point=position;
          if(cameraPosition.y<0. && position.y<.35 && length(position.xz)>10.5){
            transformed.y=.29+4.*(position.y-.29);
            transformed.xz-=normalize(position.xz)*.012;
          }
        `)
      }
      s.fragmentShader=s.fragmentShader.replace('#include <emissivemap_fragment>',`
        totalEmissiveRadiance=vColor.rgb*mix(1.,.4,night)*mix(1.,2.,probe);
        ${id==='rotunda'?`
          float face=abs(dot(normal,normalize(vViewPosition)));
          totalEmissiveRadiance*=.64+.36*face;
          if(eye.y<0. && point.y<.35 && length(point.xz)>10.5)totalEmissiveRadiance*=.25;
        `:''}
        // Compress the narrow perimeter strip before it enters the mirror mip chain.
        // Leave direct views and the car's environment probe at full intensity.
        ${id==='alpine'?'if(eye.y<0.)totalEmissiveRadiance*=.23;':''}
      `)
    }else{
      s.fragmentShader=s.fragmentShader.replace('#include <aomap_fragment>',`
        #include <aomap_fragment>
        float y=max(point.y,0.);
        float fall=.53+.47*smoothstep(0.,.58,y);
        ${id==='rotunda'?`
          float a=atan(point.z,point.x);
          float lightPool=pow(.5+.5*cos(12.*a),8.);
          float radius=length(point.xz);
          bool column=abs(radius-8.25)<.4 && y<4.31;
          fall*=.57+lightPool*1.15*smoothstep(.8,4.,y);
          if(radius>10.5)fall*=1.-.6*smoothstep(10.77,10.99,radius);

          // Approximate the oculus and nearest section of the perimeter light
          // as local sources, evaluated with the material's own GGX response.
          IncidentLight lamp;
          lamp.visible=true;
          vec3 key=vec3(2.6,5.3,-1.7)-point;
          lamp.direction=normalize(mat3(viewMatrix)*key);
          lamp.color=vec3(1.,.94,.83)*mix(1.12,.32,night)*(column?1.:.42);
          RE_Direct(lamp,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
          if(column || radius>10.5){
            vec3 n=inverseTransformDirection(geometryNormal,viewMatrix);
            vec3 toward=column?n:vec3(-point.x/radius,0.,-point.z/radius);
            float dy=column ? .304-y:(y<2.2?.29:4.17)-y;
            vec3 offset=toward*(column ? .036:radius-10.66)+vec3(0.,dy,0.);
            lamp.direction=normalize(mat3(viewMatrix)*offset);
            lamp.color=vec3(1.,.54,.21)*mix(2.4,1.35,night)/(1.+14.*abs(dy));
            RE_Direct(lamp,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
          }
        `:id==='alpine'?`
          fall*=.82+.21*smoothstep(-.1,.45,sin(point.x*1.73+point.z*1.48+y*.7));
          if(y>4.36)fall*=.65+.35*smoothstep(0.,.21,4.99-y);
        `:`
          fall*=.68+.88*exp(-3.*abs(sin(point.z*1.232)));
          totalEmissiveRadiance+=vec3(.078,.007,.001)*exp(-abs(y-.2)*4.);
        `}
        reflectedLight.indirectDiffuse*=fall;
        reflectedLight.indirectSpecular*=min(fall,1.);
      `)
    }
  }
  return mat
}
