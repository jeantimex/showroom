cbuffer Camera : register(b0) {
    row_major float4x4 viewProjection;
    float3 eye;
    float aspect;
    row_major float4x4 previousVP;
    float2 viewport;
    uint mode;
    uint moved;
    float4 lens; // Near, far, tangent of half vertical FOV, probe flag.
};

struct Surface {
    float4 clip : SV_Position;
    // A thin triangle can cover a sample but miss the pixel center.
    // Interpolate inside the triangle to avoid extrapolating negative AO.
    centroid float3 position : POSITION;
    centroid float3 normal : NORMAL;
    centroid float3 color : COLOR;
    centroid float4 finish : TEXCOORD;
};

Surface carVS(float3 p : POSITION, float3 n : NORMAL, float3 color : COLOR, float4 finish : TEXCOORD) {
    Surface o;
    o.clip = mul(float4(p, 1), viewProjection);
    o.position = p;
    o.normal = n;
    o.color = color;
    o.finish = finish;
    return o;
}

float3 film(float3 x) {
    return pow(saturate(x * (2.51*x+.03) / (x*(2.43*x+.59)+.14)), 1./2.2);
}

Texture2D<float4> alps : register(t2);
Texture2D<float4> landscape : register(t3);
Texture2D<float4> concrete : register(t4);
Texture2D<float4> paving : register(t5);
TextureCube<float4> enclosure : register(t6);
SamplerState panorama : register(s0);
SamplerState repeatUV : register(s1);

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

float4 hallPS(Surface s) : SV_Target {
    float3 p=s.position;
    float3 d=normalize(p-eye);
    float3 n=normalize(s.normal);
    int material=int(s.finish.z+.5);
    bool capture=lens.w>0;
    if(!capture) {
        // Peel away the roof and near walls when orbiting outside the room.
        if(eye.y>4.1 && p.y>4.1) discard;
        if(max(abs(eye.x),abs(eye.z))>8 && dot(p.xz,eye.xz)>60) discard;
    }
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
        float3 glass=lerp(view*float3(.85,.92,.96),reflected,f*.55);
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
        c*=lerp(stone,stone.ggg,.65)*float3(1.48,1.58,1.75);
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
    float3 bound=float3(r.x<0 ? -10.8 : 10.8,r.y<0 ? 0 : 4.96,r.z<0 ? -10.8 : 10.8);
    float3 t=abs(bound-p)/max(abs(r),.00001);
    return p+r*min(t.x,min(t.y,t.z))-float3(0,1,0);
}

float3 reflection(float3 p, float3 r, float rough) {
    float3 ray=normalize(roomRay(p,r));
    float lod=clamp(log2(max(.01,rough)*110),0,6);
    float3 sharp=enclosure.SampleLevel(panorama,ray,lod).rgb;
    float3 broad=lerp(float3(.11,.12,.14),environment(r,rough)*1.6,smoothstep(-.2,.2,r.y));
    return lerp(sharp,broad,.12+.88*smoothstep(.07,.42,rough));
}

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

float3 arancio(Surface s, float3 n, float3 v, float3 diffuse, float footprint) {
    float octave=max(0,log2(max(1,footprint*2400)));
    float3 p=s.position*2400*exp2(-floor(octave));
    float3 fleck=lerp(grain(p),grain(p*.5),frac(octave));
    float fade=1-.75*smoothstep(1,4.5,octave);
    float3 flakeNormal=normalize(n+.075*fade*fleck);
    float loading=s.finish.w*s.finish.z;
    float metal=s.finish.z+.48*loading*(1-s.finish.z);
    float facing=saturate(dot(n,v));
    // Longer path through the pigmented binder at grazing angles.
    float path=1-sqrt(1-.44*(1-facing*facing));
    float3 pigment=pow(max(s.color,.002),1+path*(.38+.48*metal))*(1-.21*metal*(1-facing));
    float3 base=pigment*diffuse*(1-metal)*(1+.12*s.finish.w*fade*fleck.z);
    // IOR 1.6 and warm #ffa070 specular tint, underneath the varnish.
    float3 f0=lerp(.05325*float3(1,.352,.162),pigment,metal);
    float3 reflected=reflection(s.position,reflect(-v,flakeNormal),s.finish.y);
    float3 baseFresnel=f0+(1-f0)*pow(path,5);
    base+=reflected*baseFresnel*(1-.84*s.finish.y);

    // Independent dielectric coat, IOR 1.5. Attenuate the underlying paint
    // as the surface reflects more incident light toward grazing angles.
    float coat=.6*(.04+.96*pow(1-facing,5));
    float3 gloss=reflection(s.position,reflect(-v,n),.035);
    float luminance=dot(gloss,float3(.2126,.7152,.0722));
    gloss=lerp(gloss,luminance.xxx,.85);
    return lerp(base,gloss,coat);
}

float4 carPS(Surface s) : SV_Target {
    float3 v=normalize(eye-s.position);
    float3 n=normalize(s.normal);
    float3 r=reflect(-v,n);
    float ao=lerp(.12,1,saturate(s.finish.x));
    float rough=s.finish.y;
    float metal=saturate(s.finish.z);
    float3 light=normalize(float3(-.35,.82,.5));
    float3 diffuse=environment(n,1)*1.8+.58*saturate(dot(n,light));
    float footprint=length(fwidth(s.position));
    if (s.finish.w>0) return float4(arancio(s,n,v,diffuse,footprint)*ao,1);
    float3 env=reflection(s.position,r,rough);
    float3 f0=lerp(.045,s.color,metal);
    float3 f=f0+(1-f0)*pow(1-saturate(dot(n,v)),5);
    float3 c=s.color*diffuse*(1-metal)*ao + env*f*(1-.84*rough)*ao;
    c+=max(0,-s.finish.z)*s.color;
    return float4(c,1);
}

float4 studioVS(uint id : SV_VertexID) : SV_Position {
    return float4(id==1?3:-1,id==2?3:-1,0,1);
}

float3 viewRay(float2 uv) {
    float2 xy=(uv-.5)*float2(2*aspect,-2);
    float3 focus=lens.w<0 ? float3(0,.58,.46) : float3(0,.68,0);
    float3 forward=normalize(focus-eye);
    float3 right=normalize(cross(forward,float3(0,1,0)));
    float3 up=cross(right,forward);
    return forward+lens.z*(right*xy.x+up*xy.y);
}

float4 studioPS(float4 pixel : SV_Position, out float depth : SV_Depth) : SV_Target {
    float2 uv=pixel.xy/viewport;
    float2 xy=(uv-.5)*float2(2*aspect,-2);
    float3 ray=viewRay(uv);
    float3 p=eye+ray*eye.y/max(.0001,-ray.y);
    float3 stone=paving.SampleLevel(repeatUV,p.xz*.29,0).rgb;
    float3 ground=float3(.15,.195,.27)*(.56+2*stone);
    float2 joint=abs(frac(p.xz/1.8+.5)-.5);
    ground*=.83+.17*smoothstep(0,.003,min(joint.x,joint.y));
    float3 bounce=enclosure.SampleLevel(panorama,roomRay(p,reflect(normalize(ray),float3(0,1,0))),5.4).rgb;
    ground+=bounce*.25;
    float2 d=max(abs(p.xz)-float2(.68,1.84),0);
    float shade=1-.93*exp(-dot(d,d)*4);
    float2 wheel=abs(p.xz)-float2(.865,p.z>0?1.457:1.262);
    shade*=1-.96*exp(-dot(wheel,wheel)*42);
    float3 c=ground*shade;
    float4 clip=mul(float4(p,1),viewProjection);
    depth=ray.y<0 ? saturate(clip.z/clip.w) : 1;
    return float4(c*(1-.13*dot(xy,xy)),1);
}

Texture2DMS<float4,4> hdrSamples : register(t0);
Texture2DMS<float,4> depthSamples : register(t1);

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
    o.display=0;
    o.hdr=0;
    o.depth=1;
    int nearest=0;
    [unroll] for(int k=0;k<4;++k){
        float4 c=hdrSamples.Load(at,k);
        o.hdr+=.25*c;
        // Preserve the prototype's film curve before averaging display samples.
        o.display+=.25*float4(film(c.rgb),1);
        float z=depthSamples.Load(at,k);
        if(z<o.depth){
            o.depth=z;
            nearest=k;
        }
    }
    float2 uv=(pixel.xy+depthSamples.GetSamplePosition(nearest))/viewport;
    float3 ray=viewRay(uv);
    float viewZ=lens.x*lens.y/(lens.y-o.depth*(lens.y-lens.x));
    float4 world=o.depth<1 ? float4(eye+ray*viewZ,1) : float4(ray,0);
    float4 previous=mul(world,previousVP);
    float2 oldUV=previous.xy/max(.0001,previous.w)*float2(.5,-.5)+.5;
    o.velocity=moved && previous.w>.0001 ? (oldUV-uv)*viewport : 0;
    if(mode==2)o.display=float4(film(o.hdr.rgb*.25),1);
    if(mode==3)o.display=float4((1-smoothstep(3,13,viewZ)).xxx,1);
    if(mode==4){
        float speed=length(o.velocity);
        float2 dir=o.velocity/max(speed,.0001);
        float3 wheel=.54+.46*float3(dir.x,-.5*dir.x+.866*dir.y,-.5*dir.x-.866*dir.y);
        o.display=float4(lerp(float3(.045,.063,.085),wheel,1-exp(-.5*speed)),1);
    }
    return o;
}
