cbuffer Camera : register(b0) {
    row_major float4x4 viewProjection;
    float3 eye;
    float aspect;
    row_major float4x4 previousVP;
    float2 viewport;
    uint mode;
    uint moved;
    float4 lens; // Near, far, tangent of half vertical FOV, probe flag.
    float2 jitter; // Offset of the sample grid in pixels, positive down.
    uint accumulated;
    float sharpAmount;
    float2 renderScale; // Active render rectangle divided by allocated size.
};

Texture2D<float4> carAtlas : register(t21);
// First record holds wheel offsets and window transmission.
StructuredBuffer<float4> vehicleData : register(t22);

float2 atlasCoords(float4 tile,float inset) {
    float cell=round(tile.z);
    float2 origin=float2(fmod(cell,8),floor(cell/8))/8;
    return origin+clamp(frac(tile.xy)*tile.w,inset,tile.w-inset);
}

// Retain the SF-26's white engine cover and carbon regions.
float3 livery(float3 albedo,float3 pigment) {
    return lerp(albedo,pigment,smoothstep(.01,.39,albedo.r-max(albedo.g,albedo.b)));
}

struct Surface {
    float4 clip : SV_Position;
    // A thin triangle can cover a sample but miss the pixel center.
    // Interpolate inside the triangle to avoid extrapolating negative AO.
    centroid float3 position : POSITION;
    centroid float3 normal : NORMAL;
    centroid float3 color : COLOR;
    centroid float4 finish : TEXCOORD;
    centroid float4 atlas : TEXCOORD2;
    nointerpolation float tag : TEXCOORD1;
};

Surface carVS(float3 p : POSITION, float3 n : NORMAL, float3 color : COLOR, float4 finish : TEXCOORD) {
    Surface o;
    o.clip = mul(float4(p, 1), viewProjection);
    // Keep both camera matrices unjittered for motion and ray reconstruction.
    o.clip.xy+=float2(-2,2)*jitter/max(viewport,1)*o.clip.w;
    o.position = p;
    o.normal = n;
    o.color = color;
    o.finish = finish;
    o.atlas=0;
    o.tag = finish.w;
    return o;
}

Surface vehicleVS(float3 p : POSITION, float3 n : NORMAL, float3 color : COLOR,
                  float4 finish : TEXCOORD, uint id : SV_VertexID) {
    Surface s=carVS(p,n,color,finish);
    s.atlas=vehicleData[id+1];
    return s;
}

// Daylight grade from showroom/render/pipeline.js. Keep display-linear RGB
// for the neighborhood filter before encoding the UNORM swap chain.
float3 film(float3 x, float2 uv) {
    const float3 weights=float3(.2126,.7152,.0722);
    x=lerp(dot(x,weights).xxx,x,1.02);
    float l=max(.0001,dot(x,weights));
    x*=pow(l/.18,.039+.021*smoothstep(.004,.18,l));
    x*=1-.22*smoothstep(.3,.833,length((uv-.5)*float2(1.15,1)));
    x=max(0,x);
    float3 toe=.22*pow(x/.22,1.23);
    float3 shoulder=1-.468*exp(-max(x-.532,0)/.468);
    return lerp(lerp(toe,x,smoothstep(0,.22,x)),shoulder,step(.532,x));
}

Texture2D<float4> alps : register(t2);
Texture2D<float4> landscape : register(t3);
Texture2D<float4> concrete : register(t4);
Texture2D<float4> paving : register(t5);
TextureCube<float4> enclosure : register(t6);
Texture2D<float4> mirror : register(t7);
Texture2D<float4> bodyMask : register(t8);
Texture2D<float4> sourceLevel : register(t9);
Texture2D<float> carDepth : register(t10);
Texture2D<float4> pierMask : register(t11);
SamplerComparisonState depthCompare : register(s3);
SamplerState panorama : register(s0);
SamplerState repeatUV : register(s1);
SamplerState clampUV : register(s2);

static const float2 sunSlope=float2(-1.23,.37);

// Orthonormal frame in texture coordinates (+Y down, +Z away from light).
float3 lightSpace(float3 v) {
    float3 z=-normalize(float3(sunSlope.x,1,sunSlope.y));
    float3 x=normalize(cross(z,float3(0,1,0)));
    return float3(dot(v,x),dot(v,cross(z,x)),dot(v,z));
}

float3 shadowPoint(float3 p) {
    return .5+lightSpace(p-float3(0,.8,0))/6.6;
}

float4 shadowVS(float3 p : POSITION) : SV_Position {
    float3 q=shadowPoint(p);
    return float4((q.xy-.5)*float2(2,-2),q.z,1);
}

float blockedLight(float3 p, float3 n) {
    float3 axis=lightSpace(n);
    float3 q=shadowPoint(p);
    if(-axis.z<=.12 || any(abs(q-.5)>.49)) return 0;
    uint width,height;
    carDepth.GetDimensions(width,height);
    float texel=1./width;
    // Shift comparisons along the receiver plane on steep arches and doors.
    float2 slope=-axis.xy/axis.z;
    q.z-=texel*(.65+length(slope));
    float blocked=0;
    float2 dir=float2(1,0);
    [unroll] for(int i=0;i<16;i++) {
        float2 offset=dir*((i+.5)/16.)*texel*2.2;
        blocked+=1-carDepth.SampleCmpLevelZero(depthCompare,q.xy+offset,q.z+dot(offset,slope));
        dir=dir*-.73737+float2(-dir.y,dir.x)*.67549;
    }
    return smoothstep(.12,.65,-axis.z)*blocked/16;
}

float4 contactVS(float3 p : POSITION, uint instance : SV_InstanceID, out float2 mask : COLOR) : SV_Position {
    mask=instance==0 ? float2(1,0) : float2(0,1);
    float2 projected=p.xz-p.y*sunSlope*mask.y;
    return float4(projected*float2(.25,-.25),0,1);
}

float4 contactPS(float4 pixel : SV_Position, float2 mask : COLOR) : SV_Target {
    return float4(mask,0,1);
}

float4 downsamplePS(float4 pixel : SV_Position) : SV_Target {
    uint w,h;
    sourceLevel.GetDimensions(w,h);
    float2 uv=pixel.xy/float2(w>>1,h>>1);
    return sourceLevel.SampleLevel(clampUV,uv,0);
}

// Sample halfway between texel centres for a 2x2 linear filter per level.
float4 filterPS(float4 pixel : SV_Position) : SV_Target {
    float2 q=2*pixel.xy/viewport-1;
    float3 d;
    if(mode==0) d=float3(1,-q.y,-q.x);
    else if(mode==1) d=float3(-1,-q.y,q.x);
    else if(mode==2) d=float3(q.x,1,q.y);
    else if(mode==3) d=float3(q.x,-1,-q.y);
    else if(mode==4) d=float3(q.x,-q.y,1);
    else d=float3(-q.x,-q.y,-1);
    return enclosure.SampleLevel(panorama,d,0);
}

float2 skyUV(float3 d) {
    return float2(atan2(d.z,d.x)*.15915494+.146,.4765-asin(clamp(d.y,-1,1))*.31830989);
}

float3 environment(float3 d, float roughness) {
    float3 sky=alps.SampleLevel(panorama,skyUV(d),roughness*5).rgb;
    return lerp(sky.ggg,sky,.45);
}

// Reflection hits use the probe lighting from the actual hit position.
#ifdef SHOWROOM_DXR
float4 hallLight(Surface s,float3 d) {
    const bool capture=true;
    float3 p=s.position;
#else
float4 hallPS(Surface s) : SV_Target {
    float3 p=s.position;
    float3 d=normalize(p-eye);
    bool capture=lens.w>0;
    if(!capture) {
        // Peel away the roof and near walls when orbiting outside the room.
        if(eye.y>4.1 && p.y>4.1) discard;
        if(max(abs(eye.x),abs(eye.z))>8 && dot(p.xz,eye.xz)>60) discard;
    }
#endif
    float3 n=normalize(s.normal);
    int material=int(s.finish.z+.5);
    if(material==4) {
        float2 uv=skyUV(d);
        bool roof=p.y>4.8;
        if(capture) {
            float3 sky=alps.SampleLevel(panorama,uv,0).rgb;
            return float4(roof ? sky*1.4+float3(.32,.37,.42) : sky*1.15,1);
        }
        float3 view=landscape.SampleLevel(panorama,float2(uv.x,uv.y/.75),0).rgb;
        float grazing=1-saturate(abs(dot(n,d)));
        float f=.045+.955*pow(grazing,4);
        float3 reflected=environment(reflect(d,n),.3);
        float3 glass=lerp(view*float3(1.19,1.23,1.24),reflected,f*.55);
        if(!roof) {
            float3 r=reflect(d,n);
            float2 hit=p.xz+r.xz*(4.57-p.y)/max(.001,r.y);
            float2 cell=abs(frac(hit/1.8+.5)-.5);
            float grid=smoothstep(.035,.075,min(cell.x,cell.y));
            float ceiling=(1-smoothstep(10,10.8,max(abs(hit.x),abs(hit.y))))*smoothstep(.02,.18,r.y);
            glass=lerp(glass,glass*.8+grid*float3(.6,.7,.85),ceiling*f);
        }
        return float4(glass*(roof ? 1.45 : 1),1);
    }
    if(material==3) return float4(s.color*(capture ? 1.5 : .68),1);
    if(material==5 && s.finish.w>.5) return float4(float3(1,1.015,1.035)*(capture ? 14 : 4),1);
    float3 lighting=.25+environment(n,1)*1.2+.35*saturate(dot(n,normalize(float3(-1,.8,.3))));
    float3 c=s.color*lighting;
    if(material==0) {
        float3 stone=concrete.SampleLevel(repeatUV,s.finish.xy*float2(1,-1),0).rgb;
        c*=lerp(stone,stone.ggg,.65)*float3(1.68,1.74,1.7);
    } else {
        float edge=pow(1-saturate(abs(dot(n,d))),4);
        c*=.34+.5*edge;
    }
    float contact=smoothstep(0,.45,p.y)*smoothstep(0,.56,abs(4.54-p.y));
    return float4(c*(.55+.45*contact),1);
}

// Box projection shifts the lookup from the vehicle centre to the actual
// reflection point. Use the same dimensions as the curtain wall and roof.
float3 roomRay(float3 p, float3 r) {
    float3 bound=float3(r.x<0 ? -10.8 : 10.8,r.y<0 ? 0 : 4.57,r.z<0 ? -10.8 : 10.8);
    float3 t=abs(bound-p)/max(abs(r),.00001);
    return p+r*min(t.x,min(t.y,t.z))-float3(0,1,0);
}

float3 reflection(float3 p, float3 r, float rough) {
    float3 ray=normalize(lerp(normalize(roomRay(p,r)),r,smoothstep(.15,.6,rough)));
    float lod=clamp(log2(max(.01,rough)*110),0,6);
    float3 sharp=enclosure.SampleLevel(panorama,ray,lod).rgb;
    float3 broad=lerp(float3(.11,.12,.14),environment(r,rough)*1.6,smoothstep(-.2,.2,r.y));
    return lerp(sharp,broad,.12+.88*smoothstep(.07,.42,rough));
}

#ifdef SHOWROOM_DXR
#include "reflections.hlsli"
#endif

// Smooth, body-fixed grain. Blend between cell sizes as the pixel footprint changes.
float3 grainHash(float3 cell) {
    float3 q=frac(cell*float3(.1031,.1030,.0973));
    q+=dot(q,q.yxz+33.33);
    return 2*frac((q.xxy+q.yxx)*q.zyx)-1;
}

float3 grainPlane(float3 cell, float2 t) {
    return lerp(lerp(grainHash(cell),grainHash(cell+float3(1,0,0)),t.x),
                lerp(grainHash(cell+float3(0,1,0)),grainHash(cell+float3(1,1,0)),t.x),t.y);
}

float3 grain(float3 p) {
    float3 cell=floor(p), t=smoothstep(0,1,frac(p));
    return lerp(grainPlane(cell,t.xy),grainPlane(cell+float3(0,0,1),t.xy),t.z);
}

float3 arancio(Surface s, float3 n, float3 v, float3 diffuse, float footprint, float variation) {
    bool fine=s.tag>1;
    float3 fleck;
    float fade;
    if(fine) {
        // Match the Web paint's two scales of unresolved pearl clusters.
        float groupBlend=smoothstep(.00035,.0024,footprint);
        fleck=.5*lerp(grain(s.position*1650),grain(s.position*610),groupBlend);
        float span=footprint*285;
        fade=rsqrt(1+span*span);
    } else {
        float octave=max(0,log2(max(1,footprint*2400)));
        float3 p=s.position*2400*exp2(-floor(octave));
        fleck=lerp(grain(p),grain(p*.5),frac(octave));
        fade=1-.76*smoothstep(1,4.5,octave);
    }
    float3 flakeNormal=normalize(n+.07*fade*fleck);
    float density=fine ? 0 : s.tag;
    float loading=density*s.finish.z;
    float metal=s.finish.z+.48*loading*(1-s.finish.z);
    float facing=saturate(dot(n,v));
    // Longer path through the pigmented binder at grazing angles.
    float path=1-sqrt(1-.44*(1-facing*facing));
    float3 pigment=pow(max(s.color,.002),1+path*(.38+.48*metal))*(1-.21*metal*(1-facing));
    // Exposed aluminium returns neutral light. Mix in square-root space
    // and restore the original pigment luminance as in metallicPaint.
    const float3 weights=float3(.2126,.7152,.0722);
    float energy=dot(pigment,weights);
    float3 tint=lerp(sqrt(pigment),sqrt(energy).xxx,.13*metal);
    pigment=tint*tint*(energy/dot(tint*tint,weights));
    float3 base=pigment*diffuse*(1-metal)*(1+.49*density*fade*fleck.z);
    // IOR 1.6 and warm #ffa070 specular tint, underneath the varnish.
    float3 f0=lerp(.05325*float3(1,.352,.162),pigment,metal);
    float3 reflected=reflection(s.position,reflect(-v,n),s.finish.y);
    float resolved=1-smoothstep(.0003,.00165,footprint);
    float width=lerp(.23,.135,resolved)-.055*loading*(1-resolved);
    float3 flakes=reflection(s.position,reflect(-v,flakeNormal),width);
    float weight=metal*lerp(.055,.46,smoothstep(.18,.93,facing));
    if(fine) weight=max(weight,.09*smoothstep(.1,.75,facing));
    reflected=lerp(reflected,flakes,lerp(weight,.68*lerp(.26,1,facing),loading));
    if(fine) {
        float alignment=dot(fleck,reflect(-v,n));
        float sheen=smoothstep(.24,.47,alignment)*fade;
        float incident=smoothstep(.16,1.4,dot(flakes,weights));
        base*=1+.135*fleck.z*fade;
        reflected+=float3(1,.98,.94)*sheen*(.8+2.2*incident);
    }
    float3 baseFresnel=f0+(1-f0)*pow(path,5);
    base+=reflected*baseFresnel*(1-.84*s.finish.y);

    // Independent dielectric coat, IOR 1.5. Attenuate the underlying paint
    // as the surface reflects more incident light toward grazing angles.
    float coat=.64*(.04+.96*pow(1-facing,5));
    float3 peel=grain(s.position*385)*(1-smoothstep(.001,.006,footprint));
    float3 ray=reflect(-v,normalize(n+.003*peel));
    float rough=min(.18,.035+.18*variation);
    float3 gloss=reflection(s.position,ray,rough);
#ifdef SHOWROOM_DXR
    gloss=traceReflection(s.position+.003*n,ray,gloss,.78,rough);
#endif
    float3 haze=reflection(s.position,ray,rough+.13);
    gloss=lerp(gloss,haze,(.17+.22*loading)*(1-.58*facing));
    float luminance=dot(gloss,weights);
    gloss=lerp(gloss,luminance*float3(1.06,1,.9),.85);
    gloss=gloss*1.17+.25*saturate(n.y);
    return lerp(base,gloss,coat)*lerp(.88,1,smoothstep(-.65,-.22,n.y));
}

float4 lensPS(Surface s) : SV_Target {
    float3 n=normalize(s.normal), v=normalize(eye-s.position);
    float facing=saturate(abs(dot(n,v)));
    float3 reflected=reflection(s.position,reflect(-v,n),.05);
    float3 tint=s.position.z>0 ? float3(.92,.97,1) : float3(1,.22,.16);
    return float4(tint*reflected,.075+.38*pow(1-facing,5));
}

float3 headlamp(float3 optic,float facing) {
    float pitch=optic.z*370;
    float radius=length(optic.xy);
    float prism=cos(pitch*6.283185)*(1-smoothstep(.18,.5,fwidth(pitch)));
    float rings=cos(radius*52)*(1-smoothstep(.025,.065,fwidth(radius)));
    float guide=.17+smoothstep(.28,.94,facing)*(.74+.085*prism);
    float cup=.63+.18*rings+.16*facing+1.1*(1-smoothstep(.2,.59,radius));
    float lamp=lerp(cup,.075+.26*facing,smoothstep(.67,.8,radius));
    return float3(.77,.90,1.05)*(optic.z>0 ? guide : lamp);
}

float4 carPS(Surface s) : SV_Target {
    float3 v=normalize(eye-s.position);
    float3 n=normalize(s.normal);
    float3 r=reflect(-v,n);
    // The GLB contains two-sided intake liners. A back face must not
    // receive full-strength grazing reflections through every opening.
    float back=dot(n,v)<0 ? .18 : 1;
    n=faceforward(n,-v,n);
    float ao=lerp(.08,1,saturate(s.finish.x))*back;
    float rough=s.finish.y;
    float metal=saturate(s.finish.z);
    float3 light=normalize(float3(sunSlope.x,1,sunSlope.y));
    float shadow=.48*blockedLight(s.position,n);
    float3 diffuse=environment(n,1)*1.8+.58*saturate(dot(n,light));
    float footprint=length(fwidth(s.position));
    float variation=length(fwidth(r));
    float tag=s.tag;
    float2 tex=s.atlas.xy;
    float2 dx=ddx(tex), dy=ddy(tex);
    if(s.atlas.w>0) {
        float size=s.atlas.w;
        float inset=clamp(max(length(dx),length(dy))*size,.5/4096,8./4096);
        float2 at=atlasCoords(s.atlas,inset);
        float4 map=carAtlas.SampleGrad(clampUV,at,dx*size,dy*size);
        clip(map.a-.45);
        if(tag>0) {
            s.color=livery(map.rgb,s.color);
        } else s.color*=map.rgb;
    }
    float facing=saturate(dot(n,v));
    if (tag>0) {
        // Balance the side windows and overhead sky separately. The orange
        // pigment stays the same as the GLB adapter's Arancio Argos swatch.
        float side=1-smoothstep(.1,.8,n.y);
        float3 fill=lerp(float3(.94,1.09,1.57),float3(1.26,1.48,1.95),side);
        fill*=1-.16*saturate(dot(n,light));
        fill*=lerp(.32,1,smoothstep(-.5,.05,n.y));
        // Keep skylight on upward-facing splitter edges near the floor.
        float low=1-smoothstep(.13,.36,s.position.y);
        fill*=1-.16*low*(1-saturate(n.y));
        fill+=float3(.17,.16,.21)*saturate(n.z);
        float3 paint=arancio(s,n,v,diffuse*fill,footprint,variation);
        return float4(paint*ao*(1-shadow),1);
    }
    if(tag==-2) return float4(headlamp(s.color,abs(dot(n,v))),1);
    if(tag==-3) return float4(float3(.009,.011,.014)*ao*(1-shadow),1);
    float3 env=reflection(s.position,r,rough)*1.45;
    float3 f0=lerp(.045,s.color,metal);
    float3 f=f0+(1-f0)*pow(1-facing,5);
    float3 c=s.color*diffuse*(1-metal)+env*f*(1-.84*rough);

    if(tag<0 && tag>-1) {
        float coat=.04+.96*pow(1-facing,5);
        c=lerp(c,reflection(s.position,r,min(.35,-tag+.24*variation)),coat);
    }
    if(tag==-4) c*=.72;
    // Cabin leather and carpet see diffuse light through the glazing.
    // Suppress the outdoor specular lobe on the shaded instrument panel.
    if(tag==-5) {
        float3 leather=s.color*diffuse*(1-metal);
        c=leather*1.45+env*f*(1-.84*rough)*.4;
    }
    c*=ao*(1-shadow);
    c+=max(0,-s.finish.z)*s.color;
    return float4(c,1);
}

float4 studioVS(uint id : SV_VertexID) : SV_Position {
    return float4(id==1?3:-1,id==2?3:-1,0,1);
}

float3 viewRay(float2 uv) {
    float2 xy=(uv-.5)*float2(2*aspect,-2);
    float3 forward=viewProjection._14_24_34;
    float3 right=normalize(viewProjection._11_21_31);
    float3 up=normalize(viewProjection._12_22_32);
    return forward+lens.z*(right*xy.x+up*xy.y);
}

float contactLight(float2 p) {
    float2 uv=p*.125+.5;
    float nearBody=bodyMask.SampleLevel(clampUV,uv,3.2).r;
    float broad=bodyMask.SampleLevel(clampUV,uv,5.35).r;
    float body=1-.59*nearBody-.37*broad+.11*nearBody*broad;
    float3 axle=vehicleData[0].xyz;
    float2 wheel=abs(p)-float2(axle.x,p.y<0 ? axle.z : axle.y);
    float tire=length(wheel*float2(1,.89));
    return body*(1-exp(-18*max(0,tire-.11)));
}

float3 floorReflection(float2 uv, float roughness, float occlusion, float grazing) {
    float level=roughness*9+1.45*(1-occlusion)+.18*smoothstep(.55,1,occlusion);
    level=clamp(level+log2(viewport.y/450),.25,6);
    float2 delta=exp2(level)*float2(.43,.42+.22*grazing)/viewport;
    // Keep both trilinear levels inside complete mirror texels.
    float block=exp2(ceil(level));
    float2 limit=(floor(viewport/block)-.5)*block/viewport;
    float3 light=0;
    [unroll] for(int x=-1;x<=1;x+=2)
        [unroll] for(int y=-1;y<=1;y+=2)
        {
            float2 at=uv+float2(x,y)*delta;
            if (renderScale.x<1) at=min(at,limit);
            light+=.25*mirror.SampleLevel(clampUV,at*renderScale,level).rgb;
        }
    float peak=max(light.r,max(light.g,light.b));
    return light/(1+.28*max(0,peak-1));
}

float4 studioPS(float4 pixel : SV_Position, out float depth : SV_Depth) : SV_Target {
    float2 uv=pixel.xy/viewport;
    float3 ray=viewRay(uv+jitter/viewport);
    float3 p=eye+ray*eye.y/max(.0001,-ray.y);
    float2 slabUV=p.xz/3.6;
    float4 stone=paving.Sample(repeatUV,slabUV);
    float3 ground=float3(.258,.315,.425)*clamp(.88+3*stone.r,.85,1.24);
    float2 joint=abs(frac(p.xz/1.8+.5)-.5)*1.8;
    float2 footprint=max(fwidth(p.xz),.00001);
    float2 coverage=clamp((.0025+.5*footprint-joint)/footprint,0,min(1,.005/footprint));
    float seam=max(coverage.x,coverage.y);
    // Isolate fine aggregate from the broad stains in the concrete scan.
    float2 fineUV=slabUV*4.3+float2(.21,-.47);
    float4 fine=paving.Sample(repeatUV,fineUV);
    float mean=paving.SampleBias(repeatUV,fineUV,2.5).r;
    float detail=1-smoothstep(.004,.028,min(footprint.x,footprint.y));
    float grain=clamp((fine.r-mean)/max(mean,.04),-.5,.4)*detail;
    ground*=1+.34*grain;
    float light=contactLight(p.xz);
    // Soft daylight through the Alpine girders. The pier plinths sit on the
    // same 5.4 m bays as the geometry built in showroom/halls/alpine.js.
    float2 grid=abs(frac((p.xz+4.73*sunSlope)/1.8+.5)-.5)*1.8;
    float2 skylight=smoothstep(.018,.268,grid);
    float2 pier=float2(max(abs(p.x),abs(p.z))-8.4,min(abs(p.x),abs(p.z)));
    pier.y-=5.4*step(2.7,pier.y);
    float gap=length(max(abs(pier)-float2(.345,.32),0));
    float baseAO=1-.62*exp(-12*gap)-.31*exp(-2.8*gap);
    float2 pierMasks=pierMask.SampleLevel(clampUV,p.xz/24+.5,0).rg;
    float pierShadow=lerp(pierMasks.r,pierMasks.g,smoothstep(0,2.4,gap));
    float sun=skylight.x*skylight.y;
    float2 maskUV=p.xz*.125+.5;
    float cast=lerp(bodyMask.SampleLevel(clampUV,maskUV,3).g,
                    bodyMask.SampleLevel(clampUV,maskUV,4.65).g,.55);
    ground*=(.49+(.14+.35*sun)*(1-pierShadow))*(1-cast*(.31+.22*sun));
    ground*=lerp(float3(.94,.97,1),float3(1.04,1.01,.96),sun*(1-pierShadow));
    float grazing=1-saturate(-normalize(ray).y);
    ground*=.99-.13*smoothstep(.77,.94,grazing);
    ground*=.95+.08*frac(sin(dot(floor(p.xz/1.8),float2(37.3,9.2)))*437.5);
    float rough=lerp(clamp(.39*.94*stone.g-.12*grain,.23,.4),.65,seam);
    float2 ripple=(stone.ba*2-1)*.002+(fine.ba*2-1)*.003*detail;
    float3 bounce=floorReflection(uv+ripple,rough,light,grazing);
#ifdef SHOWROOM_DXR
    // Preserve the broad filtered lobe of the honed stone.
    if(ray.y<0 && max(abs(p.x),abs(p.z))<10.8) {
        float3 r=normalize(reflect(normalize(ray),normalize(float3(ripple.x,1,ripple.y))));
        bounce=traceReflection(p,r,bounce,.15*(1-seam),rough);
    }
#endif
    float spec=(.17+.22*pow(grazing,5))*(1-.9*(rough-.25));
    float3 c=ground*light*(1-.32*seam)+bounce*spec*smoothstep(0,.6,light);
    c*=baseAO*smoothstep(0,.58,light);
    float4 clip=mul(float4(p,1),viewProjection);
    depth=ray.y<0 ? saturate(clip.z/clip.w) : 1;
    // Reduce extra screen-space darkening inside the existing contact mask.
    return float4(c,light);
}

Texture2DMS<float4,4> hdrSamples : register(t0);
Texture2DMS<float,4> depthSamples : register(t1);

float4 behindPS(float4 pixel : SV_Position) : SV_Target {
    int2 at=int2(pixel.xy);
    float3 color=0;
    float z=1;
    [unroll] for(int i=0;i<4;i++) {
        color+=.25*hdrSamples.Load(at,i).rgb;
        z=min(z,depthSamples.Load(at,i));
    }
    return float4(color,lens.x*lens.y/(lens.y-z*(lens.y-lens.x)));
}

// Same parallel-sided glass profile as showroom/vehicle/glazing.js.
float4 windowLight(Surface s, bool refractCabin) {
    float3 n=normalize(s.normal);
    float3 ray=normalize(s.position-eye);
    float facing=-dot(ray,n);
    if(facing<=0) discard;
    facing=saturate(facing);
    float side=smoothstep(.55,.94,abs(n.x));
    float roof=smoothstep(.86,.995,abs(n.y));
    float profile=lerp(lerp(.94,.8,side),1.12,roof);
    float finish=lerp(lerp(.4,.85,side),1,roof);
    float coating=.9*lerp(finish,1,pow(1-facing,3));
    const float ior=1.52;
    float f0=(ior-1)/(ior+1);
    float fresnel=lerp(f0*f0,1,pow(1-facing,5))*coating;
    float3 inside=refract(ray,n,1/ior);
    float opticalDepth=profile/max(.1,-dot(inside,n));
    float transmission=pow(saturate(vehicleData[0].w),.35+.65*opticalDepth)*(1-fresnel);
    float rough=lerp(.044,.047,smoothstep(.64,.94,abs(n.x)));
    float3 radiance=reflection(s.position,reflect(ray,n),rough);
#ifdef SHOWROOM_DXR
    radiance=traceReflection(s.position+.003*n,reflect(ray,n),radiance,.84,rough);
#endif
    // Reinforce the narrow fluorescent highlight lost in the mip filter.
    float peak=dot(radiance,float3(.2126,.7152,.0722));
    float3 reflected=radiance*fresnel*(1.5+.85*smoothstep(2,7,peak));
    if(refractCabin) {
        float2 uv=s.clip.xy/viewport;
        float4 base=sourceLevel.SampleLevel(clampUV,uv*renderScale,0);
        // Project only the lateral displacement. The exit ray is parallel
        // to the incident ray and the saved alpha is linear view depth.
        float4 travel=mul(float4(inside*(.005*opticalDepth),0),viewProjection);
        float2 shift=(travel.xy*float2(.5,-.5)-travel.w*(uv-.5))*viewport/max(.1,base.a);
        shift*=min(1,5/max(.001,length(shift)));
        float2 at=uv+shift/viewport;
        float4 shifted=sourceLevel.SampleLevel(clampUV,min(at,1-.5/viewport)*renderScale,0);
        float gap=min(base.a,shifted.a)-1/s.clip.w;
        float2 edge=min(at,1-at)*viewport;
        float valid=smoothstep(.002,.022,gap)*smoothstep(0,2,min(edge.x,edge.y));
        float3 absorption=exp(-float3(.066,.006,.023)*opticalDepth);
        float3 background=lerp(base.rgb,shifted.rgb,valid);
        // Retain hardware transmission for overlapping panes. At MSAA edges
        // the resolved background can be brighter than an individual sample.
        // Limit the common component so the correction stays nonnegative.
        float3 through=absorption*background;
        float3 ratio=through/max(base.rgb,.00001);
        float common=min(absorption.r,min(ratio.r,min(ratio.g,ratio.b)));
        reflected+=transmission*max(0,through-common*base.rgb);
        transmission*=common;
    }
    return float4(reflected,1-transmission);
}

float4 windowPS(Surface s) : SV_Target { return windowLight(s,true); }
float4 mirrorWindowPS(Surface s) : SV_Target { return windowLight(s,false); }

float3 viewPoint(int2 at) {
    float d=depthSamples.Load(clamp(at,0,int2(viewport)-1),0);
    float z=lens.x*lens.y/(lens.y-d*(lens.y-lens.x));
    return float3(((at+.5+jitter)/viewport*2-1)*float2(aspect,-1)*lens.z,-1)*z;
}

float3 surfaceStep(float3 p,int2 at,int2 stepUV) {
    float3 a=viewPoint(at+stepUV)-p, b=p-viewPoint(at-stepUV);
    return abs(a.z)<abs(b.z) ? a : b;
}

float horizon(float3 p,float3 v,int2 at) {
    if(any(at<0)||any(at>=int2(viewport))) return -1;
    float3 delta=viewPoint(at)-p;
    if(abs(delta.z)>1.2) return -1;
    return dot(v,delta)*rsqrt(max(1e-8,dot(delta,delta)))-.01;
}

// Integrate the two horizon arcs of each view-aligned slice. Store
// positive view depth alongside visibility for bilateral reconstruction.
float2 gtaoPS(float4 pixel : SV_Position) : SV_Target {
    uint2 cell=uint2(pixel.xy);
    int2 at=min(int2(cell)*2+1,int2(viewport)-1);
    float3 p=viewPoint(at);
    float z=-p.z;
    if(z>=17) return float2(1,z);
    float3 v=normalize(-p);
    float3 n=normalize(cross(surfaceStep(p,at,int2(0,1)),surfaceStep(p,at,int2(1,0))));
    if(dot(n,v)<0) n=-n;
    float radius=.42*.5*viewport.y/(lens.z*z);
    float jitter=frac((cell.x%5u+5u*(cell.y%5u))*.36);
    float sum=0;
    [loop] for(int i=0;i<3;++i){
        float angle=(i+jitter)*3.14159265/3;
        float3 dir=float3(cos(angle),sin(angle),0);
        float3 tangent=normalize(dir-v*dot(v,dir));
        float2 projected=float2(dot(n,tangent),dot(n,v));
        projected*=rsqrt(max(1e-7,dot(projected,projected)));
        float2 h=float2(-projected.x,projected.x);
        [loop] for(int j=1;j<=6;++j){
            int2 offset=int2(round(dir.xy*float2(1,-1)*radius*pow(saturate(j/6.),1.4)));
            float2 hit=float2(horizon(p,v,at+offset),horizon(p,v,at-offset));
            h+=max(0,hit-h)*lerp(1,2./(j+1),.6);
        }
        h=clamp(h,-1,1);
        float2 arc=acos(h)-h*sqrt(saturate(1-h*h));
        sum+=.5*(projected.y*(2-dot(h,h))+projected.x*(arc.x-arc.y));
    }
    return float2(pow(saturate(sum/3),1.15),z);
}

float2 aoAt(int2 at) {
    return sourceLevel.Load(int3(clamp(at,0,int2(ceil(viewport*.5))-1),0)).rg;
}

float depthSlope(int2 at,int2 axis,float z) {
    float a=aoAt(at+axis).y-z, b=z-aoAt(at-axis).y;
    return abs(a)<abs(b) ? a : b;
}

float2 smoothPS(float4 pixel : SV_Position) : SV_Target {
    int2 at=int2(pixel.xy);
    float z=aoAt(at).y;
    // Account for the slope of the floor before rejecting depth edges.
    float2 slope=float2(depthSlope(at,int2(1,0),z),depthSlope(at,int2(0,1),z));
    float2 sum=0;
    for(int y=-2;y<=2;++y) for(int x=-2;x<=2;++x){
        float2 tap=aoAt(at+int2(x,y));
        float gap=tap.y-z-dot(slope,float2(x,y));
        sum+=float2(tap.x,1)/(1+45*abs(gap));
    }
    return float2(sum.x/sum.y,z);
}

float contactVisibility(float2 pixel,float z) {
    if(z>=17) return 1;
    float2 sum=0;
    for(int y=-1;y<=1;++y) for(int x=-1;x<=1;++x){
        float2 uv=(pixel-.5+2.6*float2(x,y))/viewport;
        float2 limit=(2*ceil(viewport*.5)-1)/viewport;
        float2 tap=sourceLevel.SampleLevel(clampUV,min(uv,limit)*renderScale,0).rg;
        sum+=float2(tap.x,1)/(1+45*abs(tap.y-z));
    }
    return lerp(sum.x/sum.y,1,smoothstep(11,17,z));
}

struct Frame {
    float4 display : SV_Target0;
    float4 hdr : SV_Target1;
    float depth : SV_Target2;
    float2 velocity : SV_Target3;
};

// The native car is static. Reproject the closest covered sample so vectors
// at silhouettes never mix a foreground point with the background.
Frame resolvePS(float4 pixel : SV_Position) {
    int2 at=int2(pixel.xy);
    Frame o;
    o.hdr=0;
    o.depth=1;
    int nearest=0;
    [unroll] for(int k=0;k<4;++k){
        float4 c=hdrSamples.Load(at,k);
        o.hdr+=.25*c;
        float z=depthSamples.Load(at,k);
        if(z<o.depth){
            o.depth=z;
            nearest=k;
        }
    }
    float2 uv=(pixel.xy+jitter+depthSamples.GetSamplePosition(nearest))/viewport;
    float3 ray=viewRay(uv);
    float viewZ=lens.x*lens.y/(lens.y-o.depth*(lens.y-lens.x));
    float4 world=o.depth<1 ? float4(eye+ray*viewZ,1) : float4(ray,0);
    float4 previous=mul(world,previousVP);
    float2 oldUV=previous.xy/max(.0001,previous.w)*float2(.5,-.5)+.5;
    o.velocity=moved && previous.w>.0001 ? (oldUV-uv)*viewport : 0;
    float visibility=contactVisibility(pixel.xy,viewZ);
    float luminance=dot(o.hdr.rgb,float3(.2126,.7152,.0722));
    float weight=smoothstep(.25,.86,o.hdr.a)*(1-smoothstep(.4,1.3,luminance));
    o.hdr=float4(o.hdr.rgb*lerp(1,visibility,.55*weight),1);
    o.display=float4(film(o.hdr.rgb*(mode==2 ? .25 : 1),pixel.xy/viewport),1);
    if(mode==5)o.display=float4(visibility.xxx,1);
    if(mode==3)o.display=float4((1-smoothstep(3,13,viewZ)).xxx,1);
    if(mode==4){
        float speed=length(o.velocity);
        float2 dir=o.velocity/max(speed,.0001);
        float3 wheel=.54+.46*float3(dir.x,-.5*dir.x+.866*dir.y,-.5*dir.x-.866*dir.y);
        o.display=float4(lerp(float3(.045,.063,.085),wheel,1-exp(-.5*speed)),1);
    }
    return o;
}

// The scissor limits this draw to the status bitmap. GDI+ stores BGRA
// with premultiplied alpha in display space.
ByteAddressBuffer statusPixels : register(t15);
float4 statusPS(float4 pixel : SV_Position) : SV_Target {
    uint3 info=statusPixels.Load3(0);
    // A scissor edge can split a pixel quad at fractional window scales.
    // Root buffer SRVs have no hardware bounds checks for helper lanes.
    uint2 pos=min(uint2(pixel.xy)-info.z,info.xy-1);
    uint argb=statusPixels.Load(12+4*(pos.y*info.x+pos.x));
    return float4((argb>>16)&255,(argb>>8)&255,argb&255,argb>>24)/255.;
}

// Both DLAA and Super Resolution produce scene-linear HDR at display size.
float4 displayPS(float4 pixel : SV_Position) : SV_Target {
    float3 color=sourceLevel.Load(int3(int2(pixel.xy),0)).rgb;
    return float4(film(color,pixel.xy/viewport),1);
}

Texture2D<float4> currentHDR : register(t12);
Texture2D<float> currentDepth : register(t13);
Texture2D<float2> currentMotion : register(t14);

// Port of showroom/render/resolve.js. Bound negative weights by the
// headroom in every channel and protect nearby high-contrast chrome.
float4 finishPS(float4 pixel : SV_Position) : SV_Target {
    int2 p=int2(pixel.xy);
    float3 c=sourceLevel.Load(int3(p,0)).rgb;
    if(mode>=3) return float4(c,1);
    if(sharpAmount>0){
        int2 edge=int2(viewport)-1;
        int2 x=int2(1,0), y=int2(0,1);
        float3 a=sourceLevel.Load(int3(min(edge,p+x),0)).rgb;
        float3 b=sourceLevel.Load(int3(max(0,p-x),0)).rgb;
        float3 d=sourceLevel.Load(int3(min(edge,p+y),0)).rgb;
        float3 e=sourceLevel.Load(int3(max(0,p-y),0)).rgb;
        float3 lo=min(min(a,b),min(d,e)), hi=max(max(a,b),max(d,e));
        float3 safe=min(min(c,lo)/max(hi,.0001),(1-max(c,hi))/max(1-lo,.0001));
        float w=sharpAmount*clamp(min(safe.r,min(safe.g,safe.b))*.25,0,.1875);
        // DLSS Quality stores depth in the active input rectangle.
        int2 at=int2(pixel.xy*renderScale);
        float depth=currentDepth.Load(int3(at,0));
        float z=lens.x*lens.y/(lens.y-depth*(lens.y-lens.x));
        float contrast=dot(hi-lo,float3(.2126,.7152,.0722));
        w*=1-.85*(1-smoothstep(2,6,z))*smoothstep(.005,.08,contrast);
        c=saturate((c-w*(a+b+d+e))/(1-4*w));
    }
    return float4(lerp(12.92*c,1.055*pow(max(0,c),1./2.4)-.055,step(.0031308,c)),1);
}

struct TemporalFrame {
    float4 display : SV_Target0;
    float4 history : SV_Target1;
};

TemporalFrame temporalPS(float4 pixel : SV_Position) {
    int2 at=int2(pixel.xy);
    float2 uv=pixel.xy/viewport;
    // Align moving samples to pixel centers before blending. At rest
    // preserve each raw subpixel sample for the nine-frame integration.
    float3 color=currentHDR.SampleLevel(clampUV,uv-(moved ? jitter/viewport : 0),0).rgb;
    float d=currentDepth.Load(int3(at,0));
    float z=lens.x*lens.y/(lens.y-d*(lens.y-lens.x));
    float2 velocity=currentMotion.Load(int3(at,0));
    float2 oldUV=uv+velocity/viewport;
    // History is already reconstructed on the output grid. Reproject
    // with physical motion alone, including during stationary sampling.
    if(accumulated && all(oldUV>0) && all(oldUV<1)){
        float4 old=sourceLevel.SampleLevel(clampUV,oldUV,0);
        float3 world=eye+viewRay(uv+jitter/viewport)*z;
        float expected=d<1 ? mul(float4(world,1),previousVP).w : lens.y;
        float gap=abs(old.a-expected)/max(.01,expected);
        // At rest different subpixel samples legitimately straddle a depth
        // edge. Average both sides instead of selecting the last silhouette.
        float trust=moved ? 1-smoothstep(.004,.025,gap) : 1;
        // Limit stale highlights, particularly on moving glass and chrome
        // where the opaque motion vector cannot track the reflection.
        float3 lo=color, hi=color;
        [unroll] for(int y=-1;y<=1;++y) [unroll] for(int x=-1;x<=1;++x){
            int2 q=clamp(at+int2(x,y),0,int2(viewport)-1);
            float3 c=currentHDR.Load(int3(q,0)).rgb;
            lo=min(lo,c);
            hi=max(hi,c);
        }
        float3 prior=clamp(old.rgb,lo,hi);
        float weight=accumulated/(1.+accumulated);
        if(moved){
            float delta=length(prior-color)/(.05+length(color));
            weight=.85*exp(-.05*length(velocity)-1.5*delta);
        }
        color=lerp(color,prior,weight*trust);
    }
    TemporalFrame o;
    o.history=float4(color,z);
    o.display=float4(film(color,uv),1);
    return o;
}
