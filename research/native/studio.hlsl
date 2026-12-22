cbuffer Camera : register(b0) {
    row_major float4x4 viewProjection;
    float3 eye;
    float aspect;
    row_major float4x4 previousVP;
    float2 viewport;
    uint mode;
    uint moved;
    float4 lens; // Near, far, tangent of half vertical FOV, reserved.
};

struct Surface {
    float4 clip : SV_Position;
    // A thin triangle can cover a sample but miss the pixel center.
    // Interpolate inside the triangle to avoid extrapolating negative AO.
    centroid float3 position : POSITION;
    centroid float3 normal : NORMAL;
    centroid float3 color : COLOR;
    centroid float3 finish : TEXCOORD;
};

Surface carVS(float3 p : POSITION, float3 n : NORMAL, float3 color : COLOR, float3 finish : TEXCOORD) {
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

// Long studio softboxes reflected on the top coat.
float strip(float3 p, float3 r, float x, float blur) {
    float2 hit = p.xz + r.xz * (4-p.y) / max(.01,r.y);
    float2 d = abs(hit-float2(x,0)) - float2(.43,4.6);
    return (1-smoothstep(-blur,blur,max(d.x,d.y))) * smoothstep(0,.1,r.y);
}

float4 carPS(Surface s) : SV_Target {
    float3 v=normalize(eye-s.position);
    float3 n=normalize(s.normal);
    float3 r=reflect(-v,n);
    float ao=lerp(.12,1,saturate(s.finish.x));
    float rough=s.finish.y;
    float metal=saturate(s.finish.z);
    float3 light=normalize(float3(-.35,.82,.5));
    float3 diffuse=.18+.34*saturate(n.y+.35)+.95*saturate(dot(n,light))
                    +.45*saturate(dot(n,normalize(float3(1,.25,-.6))));
    float3 env=lerp(float3(.12,.12,.14),float3(.65,.78,.96),smoothstep(-.2,.42,r.y));
    float blur=.018+rough*rough*7;
    env+=float3(1,.94,.87)*strip(s.position,r,-2.6,blur)*6;
    env+=float3(.78,.9,1)*strip(s.position,r,2.6,blur)*5;
    env+=float3(.85,.9,1)*2.6*exp(-abs(r.y-.16)*16)*smoothstep(.15,.65,abs(r.x));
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
    float3 forward=normalize(float3(0,.68,0)-eye);
    float3 right=normalize(cross(forward,float3(0,1,0)));
    float3 up=cross(right,forward);
    return forward+lens.z*(right*xy.x+up*xy.y);
}

float4 studioPS(float4 pixel : SV_Position, out float depth : SV_Depth) : SV_Target {
    float2 uv=pixel.xy/viewport;
    float2 xy=(uv-.5)*float2(2*aspect,-2);
    float3 ray=viewRay(uv);
    float3 p=eye+ray*eye.y/max(.0001,-ray.y);
    float3 wall=float3(.13,.16,.21)*(.55+.75*uv.y);
    float3 ground=float3(.35,.38,.42)*(.74+.4*uv.y);
    float2 d=max(abs(p.xz)-float2(.68,1.84),0);
    float shade=1-.93*exp(-dot(d,d)*4);
    float2 wheel=abs(p.xz)-float2(.865,p.z>0?1.457:1.262);
    shade*=1-.96*exp(-dot(wheel,wheel)*42);
    float3 c=lerp(ground*shade,wall,smoothstep(4,16,length(p.xz)));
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
