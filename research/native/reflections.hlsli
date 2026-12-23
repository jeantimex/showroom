// One world-space BLAS. Its two geometries follow the SRV pairs in initRays.
RaytracingAccelerationStructure scene : register(t16);
struct HitVertex {
    float3 position, normal, color;
    float4 finish;
};
StructuredBuffer<HitVertex> hallVertices : register(t17);
StructuredBuffer<uint> hallIndices : register(t18);
StructuredBuffer<HitVertex> carVertices : register(t19);
StructuredBuffer<uint> carIndices : register(t20);

HitVertex vertexAt(bool car,uint i) {
    if(car) return carVertices[carIndices[i]];
    return hallVertices[hallIndices[i]];
}

float3 traceReflection(float3 origin,float3 direction,float3 fallback,float weight,float rough) {
    RayDesc ray;
    ray.Origin=origin;
    ray.Direction=direction;
    ray.TMin=.008;
    // The floor is analytic. Never reflect geometry below the slab.
    ray.TMax=direction.y<0 ? min(36.,max(0.,-origin.y/direction.y)) : 36.;
    if(ray.TMax<=ray.TMin) return fallback;
    RayQuery<RAY_FLAG_FORCE_OPAQUE> query;
    query.TraceRayInline(scene,RAY_FLAG_NONE,255,ray);
    while(query.Proceed()) {}
    if(query.CommittedStatus()!=COMMITTED_TRIANGLE_HIT) return fallback;

    bool car=query.CommittedGeometryIndex()==1;
    uint i=3*query.CommittedPrimitiveIndex();
    HitVertex a=vertexAt(car,i), b=vertexAt(car,i+1), c=vertexAt(car,i+2);
    float2 uv=query.CommittedTriangleBarycentrics();
    float3 w=float3(1-uv.x-uv.y,uv);
    Surface hit=(Surface)0;
    hit.position=origin+direction*query.CommittedRayT();
    hit.normal=normalize(a.normal*w.x+b.normal*w.y+c.normal*w.z);
    hit.color=a.color*w.x+b.color*w.y+c.color*w.z;
    hit.finish=a.finish*w.x+b.finish*w.y+c.finish*w.z;
    float3 light;
    if(car) {
        // A single bounce with diffuse shading, no recursive specular rays.
        float4 tile=vehicleData[1+carIndices[i]]*w.x+
                    vehicleData[1+carIndices[i+1]]*w.y+
                    vehicleData[1+carIndices[i+2]]*w.z;
        if(tile.w>0) {
            float3 map=carAtlas.SampleLevel(clampUV,atlasCoords(tile,4./4096),3).rgb;
            hit.color=a.finish.w>0 ? livery(map,hit.color) : hit.color*map;
        }
        float3 n=faceforward(hit.normal,direction,hit.normal);
        float ao=lerp(.08,1,saturate(hit.finish.x));
        light=hit.color*ao*(.25+environment(n,1)*1.6);
        if(a.finish.w==-2) light=float3(.8,.9,1);
        if(a.finish.w==-3) light=.01;
    } else {
        light=hallLight(hit,direction).rgb;
    }
    // Limit small, bright fixtures on rough surfaces.
    float peak=max(light.r,max(light.g,light.b));
    light/=1+max(0,peak-2)*(.11+rough);
    return lerp(fallback,light,weight);
}
