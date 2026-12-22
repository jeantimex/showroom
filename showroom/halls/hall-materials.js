// Map architectural surfaces to physical materials. Probe and camera passes share uniforms so
// lighting changes stay in sync.
import * as T from 'three'
import { skylight } from '../lighting/projection.js'

// Alpine's orthogonal grid lets us trace the sun through the full depth of
// the concrete without a shadow map. All distances are in showroom metres.
const roofShading = `
  // Fold the four walls into one bay. The sloping concrete ends slightly
  // inboard of the beam axis, where the lower bearing plate is centred.
  vec2 bearingGap(vec2 p,float offset,vec2 halfSize){
    vec2 local=vec2(min(abs(p.x),abs(p.y)),max(abs(p.x),abs(p.y)));
    float along=abs(mod(local.x+2.7,5.4)-2.7);
    return abs(vec2(along-offset,local.y-8.4))-halfSize;
  }
  float bearingSun(vec3 p,vec2 slope){
    float rise=max(4.31-p.y,0.);
    vec2 gap=bearingGap(p.xz+rise*slope,1.743,vec2(.195,.25));
    float blur=.009+.035*rise;
    vec2 cover=1.-smoothstep(vec2(-blur),vec2(blur),gap);
    return 1.-cover.x*cover.y;
  }
  float beamSun(vec3 p,vec2 slope){
    // Distance to the next sunward face on each axis. The ray must stay
    // inside the clear bay until it passes the top of the 140 mm beams.
    vec2 travel=abs(slope)*max(0.,4.89-p.y);
    vec2 gap=mod(-sign(slope)*p.xz,1.8)-.07-travel;
    const vec2 feather=vec2(.019);
    vec2 openBay=smoothstep(-feather,feather,gap);
    return openBay.x*openBay.y*glazingLight(p,slope,0.);
  }
  float beamAmbient(vec3 p){
    vec2 grid=abs(mod(p.xz+.9,1.8)-.9);
    // On a beam side the larger distance is to the perpendicular beam.
    float corner=max(0.,max(grid.x,grid.y)-.07);
    // The cross beam trim sits higher than the continuous girder flange.
    float base=max(0.,p.y-mix(4.574,4.63,smoothstep(.07,.08,grid.x)));
    float sky=smoothstep(4.54,4.91,p.y);
    float recess=mix(.57,1.,sky);
    float joint=1.-.44*exp(-corner/.105);
    float lip=1.-.3*exp(-base/.024);
    // The upper plate is 18 mm below the soffit on both beam sizes.
    float seat=1.;
    if(max(abs(p.x),abs(p.z))>7.8){
      float soffit=abs(p.x)>abs(p.z)?4.612:4.546;
      vec2 gap=max(bearingGap(p.xz,1.8,vec2(.265,.26)),0.);
      float distanceToPlate=length(vec3(gap,p.y-soffit+.018));
      seat=1.-.58*exp(-distanceToPlate/.085);
    }
    return recess*joint*lip*seat;
  }
`
// Reflect the nearest row of piers and the light strips in wall space.
// Use the same planes across adjacent panes so the image tracks the eye.
const glassReflection = `
  vec3 localGlass(vec3 p,vec3 ray,vec3 room,float fresnel,inout float ceiling){
    bool side=abs(p.x)>abs(p.z);
    vec3 wall=side?p.zyx:p;
    vec3 dir=side?ray.zyx:ray;
    float inward=max(.04,-sign(wall.z)*dir.z);
    vec2 slope=dir.xy/inward;
    vec2 pier=wall.xy+(abs(wall.z)-8.4)*slope;
    float bay=clamp(floor(pier.x/5.4+.5),-1.,1.)*5.4;
    float u=pier.x-bay;
    // Project both inclined legs, including their 460 mm depth at oblique angles.
    vec2 axis=vec2(-1.,1.);
    vec2 center=axis*(.94+(pier.y-2.3)*tan(.38));
    vec2 width=.16/cos(.38)+.23*abs(slope.x-axis*tan(.38)*slope.y);
    vec2 edge=abs(u-center)-width;
    float gap=max(min(edge.x,edge.y),max(.27-pier.y,pier.y-4.31));
    float blur=.024+max(fwidth(pier.x),fwidth(pier.y));
    float legs=1.-smoothstep(-blur,blur,gap);
    float base=max(abs(u)-.32-.345*abs(slope.x),abs(pier.y-.135)-.135);
    float head=max(abs(abs(u)-1.8)-.25-.26*abs(slope.x),abs(pier.y-4.44)-.13);
    float support=max(legs,1.-smoothstep(-blur,blur,min(base,head)));
    ceiling*=1.-support;
    // The broad face receives more sky than the recessed sides.
    float front=abs(abs(u-.23*slope.x)-(.94+(pier.y-.23*slope.y-2.3)*tan(.38)));
    float face=1.-smoothstep(.17-blur,.17+blur,front);
    vec3 stone=vec3(.69,.7,.68)*mix(.55,1.,face)*(1.+.45*sunlight);
    vec3 structure=mix(vec3(.14),stone,legs)*mix(1.,.22,night);
    room=mix(room,structure*fresnel,support);

    // Perimeter strip directly behind the glass, then the two central rows.
    vec2 rim=wall.xy+(abs(wall.z)-10.08)*slope;
    float rimWidth=.0175+.0325*abs(slope.y);
    float rimBlur=.008+fwidth(rim.y);
    float strip=1.-smoothstep(rimWidth-rimBlur,rimWidth+rimBlur,abs(rim.y-4.29));
    strip*=1.-smoothstep(10.36,10.42,abs(rim.x));
    vec2 tubes=p.xz+ray.xz*(4.496-p.y)/max(.001,ray.y);
    float tubeBlur=.018+min(.18,fwidth(tubes.x));
    float row=1.-smoothstep(.036-tubeBlur,.036+tubeBlur,abs(abs(tubes.x)-1.8));
    row*=1.-smoothstep(4.38,4.45,abs(tubes.y));
    row*=smoothstep(.02,.1,ray.y)*(1.-support);
    float daylight=(1.-night)*(1.-probe);
    return room+fresnel*vec3(1.,1.015,1.035)*(strip*2.6+row*3.2)*mix(1.,.4,night)*(1.+daylight);
  }
`

// Project UVs at metre scale before merging so a long beam doesn't stretch a texture.
export function projectUV(g, wood, concrete = false) {
  const { position: p, normal: n, uv } = g.attributes
  const point = new T.Vector3(),
    N = new T.Vector3(),
    axis = new T.Vector3()
  // Offset each casting before batching. Half-tile vertical steps keep
  // the formwork courses level across adjacent V supports.
  let du = 0,
    dv = 0
  if (concrete) {
    g.computeBoundingBox()
    const center = g.boundingBox.getCenter(point)
    du = Math.sin(center.x * 3.73 + center.z * 7.19 + center.y)
    dv = center.y > 4.5 ? Math.cos(center.x * 5.31 - center.z * 2.61) : du > 0 ? 0.5 : 0
  }
  for (let i = 0; i < p.count; i++) {
    point.fromBufferAttribute(p, i)
    N.fromBufferAttribute(n, i)
    if (Math.abs(N.y) > 0.8) uv.setXY(i, point.x / 3, point.z / 3)
    else {
      const u =
        g.type === 'CylinderGeometry'
          ? uv.getX(i) * 2 * Math.PI * g.parameters.radiusTop
          : point.dot(axis.set(N.z, 0, -N.x).normalize())
      if (wood) uv.setXY(i, point.y / 2.6, u / 1.15)
      else uv.setXY(i, u / 3, point.y / 3)
    }
    if (concrete) uv.setXY(i, uv.getX(i) + du, uv.getY(i) + dv)
  }
}

// Borrow fine aggregate from the seamless floor scan. Compare one channel
// to a coarser mip to discard the scan's colour and broad stains.
function concreteFinish(shader, floor) {
  shader.uniforms.aggregateMap = { value: floor.map }
  shader.uniforms.aggregateNormal = { value: floor.normalMap }
  shader.fragmentShader =
    'uniform sampler2D aggregateMap, aggregateNormal;\n' +
    shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `
      #include <map_fragment>
      vec2 aggregateUV=vMapUv*3.7+vec2(.37,.13);
      float footprint=max(length(dFdx(aggregateUV)),length(dFdy(aggregateUV)));
      float detail=1.-smoothstep(.003,.014,footprint);
      float fine=texture2D(aggregateMap,aggregateUV).r;
      float mean=texture2D(aggregateMap,aggregateUV,2.5).r;
      float grain=clamp((fine-mean)/max(mean,.04),-.5,.4)*detail;
      diffuseColor.rgb*=1.+grain*.34;
      `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `
      #include <roughnessmap_fragment>
      roughnessFactor=clamp(roughnessFactor-.18*grain,.56,.96);
      `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
      #include <normal_fragment_maps>
      vec2 relief=texture2D(aggregateNormal,aggregateUV).xy*2.-1.;
      normal=normalize(normal+tbn*vec3(relief*.58*detail,0.));
      `,
      )
}

export function surface(type, maps, night, probe, id, sunlight, sun) {
  const finish = [
    { ...maps.stone, roughness: 0.88, metalness: 0 },
    { ...maps.wood, roughness: 0.77, metalness: 0 },
    { ...maps.metal, roughness: 0.62, metalness: 0.86 },
    { color: 0, roughness: 0.28 },
    { color: 0, roughness: 0.025, ior: 1.52 },
    { ...maps.metal, roughness: 0.84, metalness: 0.65 },
  ][type]
  if (id === 'rotunda') {
    if (type === 0)
      Object.assign(finish, { roughness: 0.79, clearcoat: 0.16, clearcoatRoughness: 0.36 })
    if (type === 1)
      Object.assign(finish, { roughness: 0.86, clearcoat: 0.24, clearcoatRoughness: 0.31 })
    if (type === 2) Object.assign(finish, { roughness: 0.31, metalness: 0.92 })
    if (type === 3) Object.assign(finish, { color: 0x80766c, roughness: 0.38 })
  }
  const mat = new T.MeshPhysicalMaterial({ side: T.DoubleSide, vertexColors: true, ...finish })
  const concrete = id === 'alpine' && type === 0
  mat.normalScale.setScalar(id === 'rotunda' ? 0.63 : concrete ? 0.58 : type === 0 ? 0.38 : 0.24)
  mat.customProgramCacheKey = () => id + '-finish-' + type
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, {
      night,
      probe,
      sunlight,
      sunSlope: { value: sun },
      sky: { value: maps.sky },
      sourceHDR: { value: maps.light },
    })
    s.vertexShader =
      'varying vec3 point;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      point=position;
    `,
      )
    s.fragmentShader =
      'varying vec3 point;uniform float night,probe;uniform sampler2D sky,sourceHDR;\n' +
      (id === 'alpine' ? 'uniform vec2 sunSlope;' + skylight : '') +
      (concrete ? roofShading : '') +
      (id === 'alpine' && type === 4 ? glassReflection : '') +
      s.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `
        #include <clipping_planes_fragment>
        vec3 eye=probe>.5?vec3(0,1,0):cameraPosition;
        if(eye.y>4.1 && point.y>3.6)discard;
        // Keep the whole curtain wall visible from inside a square corner.
        bool cutaway=${id === 'alpine' ? 'max(abs(point.x),abs(point.z))<10.5 || max(abs(eye.x),abs(eye.z))>10.5' : 'true'};
        if(cutaway && point.y<4.1 && dot(point.xz,eye.xz)>dot(point.xz,point.xz)*.91 && length(point.xz)>5.)discard;
      `,
      )
    if (type === 0 || type === 1) {
      const gain = id === 'rotunda' ? [1.65, 1.23][type] : 3.15
      s.fragmentShader = s.fragmentShader.replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        ${type === 1 ? 'diffuseColor.rgb*=pow(max(diffuseColor.g/.12,.08),.32);' : ''}
        diffuseColor.rgb=clamp(diffuseColor.rgb*${gain},vec3(.0),vec3(.87));
      `,
      )
    }
    if (concrete) concreteFinish(s, maps.floor)
    if (id === 'alpine' && type === 2) {
      // Exposed fasteners have a lighter zinc finish than the dark base plate.
      s.fragmentShader = s.fragmentShader.replace(
        '#include <metalnessmap_fragment>',
        `
        #include <metalnessmap_fragment>
        if(vColor.r>.9){
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.21,.23,.25),.62);
          metalnessFactor=.73;
          roughnessFactor=.42;
        }else if(point.y<4.32 && max(abs(point.x),abs(point.z))>10.5){
          // Powder-coated aluminium and the recessed rubber glazing seals.
          bool gasket=vColor.r<.02;
          diffuseColor.rgb=mix(diffuseColor.rgb,vColor.rgb,gasket?.58:.24);
          metalnessFactor=gasket?0.:.38;
          roughnessFactor=gasket?.86:.39;
        }
      `,
      )
    }
    if (id === 'rotunda' && type === 2) {
      // Fine circumferential brush marks fade when smaller than one pixel.
      s.fragmentShader = s.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `
        #include <roughnessmap_fragment>
        float grain=sin(point.y*1680.)*cos(point.y*463.);
        roughnessFactor+=.065*grain*(1.-smoothstep(.001,.005,fwidth(point.y)));
      `,
      )
    }
    if (type === 4) {
      // A thin low-iron pane. Keep the GGX reflection from the room probe
      // and transmit the panoramic view using the world-space viewing ray.
      s.fragmentShader = s.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        vec3 d=normalize(point-eye);
        bool roof=point.y>4.8;
        // Glazing shares one world-space panorama. The WebP keeps the top
        // three quarters of the HDR, including the zenith.
        vec2 uvHDR=vec2(atan(d.z,d.x)*.15915494+.146,
          min(.9999,asin(clamp(d.y,-1.,1.))*.31830989+.5235));
        // atan jumps by a full turn at -X. Repeat wrapping fixes the sample
        // position, but mip selection also needs the shortest UV gradients.
        vec2 skyUV=vec2(uvHDR.x,(uvHDR.y-.25)/.75);
        vec2 dx=dFdx(skyUV),dy=dFdy(skyUV);
        dx.x-=round(dx.x);
        dy.x-=round(dy.x);
        vec3 landscape=textureGrad(sky,skyUV,dx,dy).rgb;
        if(probe>.5){
          vec3 hdr=min(texture2D(sourceHDR,uvHDR).rgb,vec3(48.));
          if(roof){
            // Keep the skylight dominant over the perimeter glazing.
            outgoingLight=mix(vec3(1.6,1.86,2.25)*mix(1.5,.8,night),hdr*3.4,.72*(1.-night));
            #include <opaque_fragment>
            return;
          }
          // Attenuate side fill in the lighting probe without dimming the view outside.
          landscape=hdr*mix(1.16,2.,night);
        }
        float grazing=1.-min(1.,abs(dot(normal,normalize(vViewPosition))));
        float f=.042+.958*pow(grazing,5.);
        float border=1.;
        vec3 transmitted=landscape*vec3(.96,.99,1.)*mix(roof?1.86:1.24,.055,night);
        if(!roof){
          // Measure from the exposed gasket, including the wider corner posts.
          bool side=abs(point.x)>abs(point.z);
          float along=side?point.z:point.x;
          float across=side?point.x:point.z;
          float post=min(abs(mod(along+.9,1.8)-.9)-.032,10.72-abs(along));
          float rail=min(abs(point.y-3.65)-.038,min(point.y-.201,4.32-point.y));
          vec2 pixel=fwidth(vec2(along,point.y));
          // Filter each edge independently when a pane is nearly edge-on.
          vec2 band=.014+pixel;
          vec2 weight=(1.-smoothstep(vec2(0.),band,vec2(post,rail)))*.014/band;
          float edge=max(weight.x,weight.y);
          // Slightly cooler absorption at the edge. Keep the panorama and
          // reflected rays unchanged so neither bends at a pane boundary.
          float coating=sin(floor(along/1.8)*4.13+sign(across)*1.7+(side?2.1:0.));
          transmitted*=1.+coating*vec3(.012,.008,.006);
          transmitted*=1.-vec3(.12,.022,.04)*edge*(1.+.45*grazing);
          border=1.-.3*edge;
          // Lift shaded scenery while keeping the bright sky and the car probe intact.
          float daylight=(1.-night)*(1.-probe);
          float peak=max(landscape.r,max(landscape.g,landscape.b));
          transmitted+=transmitted*vec3(.19,.23,.27)*daylight*(1.-smoothstep(.12,.86,peak));
          // Let the reflected structure build earlier at oblique angles.
          // Keep normal incidence and the room lighting probe unchanged.
          float pane=.042+.958*pow(grazing,4.);
          f=mix(f,2.*pane/(1.+pane),daylight);
        }
        ${id === 'alpine' ? 'transmitted*=mix(vec3(1.),vec3(1.42,1.3,1.12),sunlight);' : ''}
        // Project the overhead grid onto the pane at its true reflection angle.
        vec3 r=reflect(d,inverseTransformDirection(normal,viewMatrix));
        vec2 hit=point.xz+r.xz*(4.57-point.y)/max(.001,r.y);
        vec2 cells=abs(fract(hit/1.8+.5)-.5);
        float grid=smoothstep(.036,.075,min(cells.x,cells.y));
        float ceiling=roof?0.:(1.-smoothstep(10.,10.8,max(abs(hit.x),abs(hit.y))))*smoothstep(.02,.18,r.y);
        outgoingLight=mix(outgoingLight,vec3(1.6,1.86,2.25)*f*grid*mix(1.,.4,night),ceiling*.68);
        ${id === 'alpine' ? 'if(!roof)outgoingLight=localGlass(point,r,outgoingLight,f,ceiling);' : ''}
        outgoingLight=outgoingLight*.85+transmitted*(1.-f)*(.89+.11*border);
        ${
          id === 'alpine'
            ? `
        if(!roof && sunlight>0.){
          // The glass is double-sided. Get the exterior normal from the bay.
          vec2 outward=abs(point.x)>abs(point.z)?vec2(sign(point.x),0.):vec2(0.,sign(point.z));
          vec3 toSun=normalize(vec3(sunSlope.x,1.,sunSlope.y));
          float incidence=dot(outward,toSun.xz);
          // Forward scatter on the sunward facade follows the viewing ray.
          float scatter=pow(max(0.,dot(d,toSun)),6.)*max(0.,incidence);
          // Opposite panes reflect sunlight entering through the roof grid.
          float lit=max(0.,-incidence)*roofLight(point,sunSlope);
          float alignment=clamp(dot(r,toSun),0.,1.);
          float glint=pow(alignment,12.)*.85;
          if(probe<.5){
            // Concentrate the sun into a bright core and a softer halo.
            // The roof mask blocks both as the reflection crosses a beam.
            float offset=1.-alignment;
            glint=.48*glint+.85*exp2(-64.*offset)+6.*exp2(-2400.*offset);
          }
          outgoingLight+=sunColor*sunlight*border*
            (scatter*.64+glint*lit+ceiling*grid*f*1.8);
        }
      `
            : ''
        }
        #include <opaque_fragment>
      `,
      )
    } else if (type === 3) {
      if (id === 'rotunda') {
        // Only the oculus diffuser sits above the ceiling. Change its vertex
        // color for both the reflected and emitted terms, including the probe.
        s.vertexShader =
          'uniform float night;\n' +
          s.vertexShader.replace(
            '#include <color_vertex>',
            `
            #include <color_vertex>
            if(position.y>5. && night>.5)vColor.rgb=vec3(1.45,1.32,1.14);
          `,
          )
        // The 30 mm diffuser projects to less than one mirror pixel at grazing
        // angles. Spread its flux across a wider strip in the floor pass only.
        s.vertexShader = s.vertexShader.replace(
          'point=position;',
          `
          point=position;
          if(cameraPosition.y<0. && position.y<.35 && length(position.xz)>10.5){
            transformed.y=.29+4.*(position.y-.29);
            transformed.xz-=normalize(position.xz)*.012;
          }
        `,
        )
      }
      s.fragmentShader = s.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `
        totalEmissiveRadiance=vColor.rgb*mix(1.,.4,night)*mix(1.,2.,probe);
        ${
          id === 'rotunda'
            ? `
          float face=abs(dot(normal,normalize(vViewPosition)));
          totalEmissiveRadiance*=.64+.36*face;
          if(eye.y<0. && point.y<.35 && length(point.xz)>10.5)totalEmissiveRadiance*=.25;
        `
            : ''
        }
        // Compress the narrow perimeter strip before it enters the mirror mip chain.
        // Leave direct views and the car's environment probe at full intensity.
        ${id === 'alpine' ? 'if(eye.y<0.)totalEmissiveRadiance*=.23;' : ''}
      `,
      )
    } else {
      s.fragmentShader = s.fragmentShader.replace(
        '#include <aomap_fragment>',
        `
        #include <aomap_fragment>
        float y=max(point.y,0.);
        float fall=.53+.47*smoothstep(0.,.58,y);
        ${
          id === 'rotunda'
            ? `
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
        `
            : id === 'alpine'
              ? `
          fall*=.82+.21*smoothstep(-.1,.45,sin(point.x*1.73+point.z*1.48+y*.7));
          float direct=1.;
          ${
            type === 0
              ? `
          if(y>=4.57){
            fall=beamAmbient(point);
            if(sunlight>0.)direct=beamSun(point,sunSlope);
          }else{
            fall*=1.-.48*smoothstep(4.1,4.57,y);
            // Occlusion at the floor and at the steel bearing plate.
            if(y<.5 && max(abs(point.x),abs(point.z))<9.){
              fall*=1.-.62*exp(-max(y,0.)*30.);
              fall*=1.-.4*exp(-abs(y-.25)*32.);
            }
            // Widen the penumbra on concrete without moving the shadow centre.
            if(sunlight>0.)direct=roofLight(point,sunSlope,.016);
            // Fade the plate shadow down the leg, outside the contact zone.
            if(y>3.8 && max(abs(point.x),abs(point.z))<9.){
              fall*=1.-.64*exp(-max(4.31-y,0.)/.036);
              if(sunlight>0.)direct*=mix(1.,bearingSun(point,sunSlope),smoothstep(3.8,4.1,y));
            }
          }`
              : `
          if(y>4.36)fall*=.65+.35*smoothstep(0.,.21,4.99-y);
          if(sunlight>0. && y<=4.7)direct=roofLight(point,sunSlope);`
          }
          if(sunlight>0.){
            IncidentLight lamp;
            lamp.visible=true;
            lamp.direction=normalize(mat3(viewMatrix)*vec3(sunSlope.x,1.,sunSlope.y));
            lamp.color=sunColor*3.*sunlight*direct;
            RE_Direct(lamp,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
          }
        `
              : `
          fall*=.68+.88*exp(-3.*abs(sin(point.z*1.232)));
          totalEmissiveRadiance+=vec3(.078,.007,.001)*exp(-abs(y-.2)*4.);
        `
        }
        reflectedLight.indirectDiffuse*=fall;
        reflectedLight.indirectSpecular*=min(fall,1.);
      `,
      )
    }
  }
  return mat
}
