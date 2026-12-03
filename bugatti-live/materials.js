import * as T from 'three';
import {finishCarMaterial} from './car-finish.js';
import {applyCarProbe} from './car-probe.js';

export async function finishMaterials(root,asset) {
  const load = async name => {
    const t=await new T.TextureLoader().loadAsync(asset(name));
    t.colorSpace=T.SRGBColorSpace;
    t.anisotropy=8;
    return t;
  };
  const [walls,columns,irradiance,ceilingMap,roadColor,roadRoughness,floorField,paint]=await Promise.all(
    ['wall-radiance.jpg','column-radiance.jpg','floor-irradiance.jpg','ceiling-radiance.jpg','asphalt-color.webp','asphalt-roughness.webp','floor-grazing.webp','wall-paint.png'].map(load)
  );
  const atlasMaterial=texture=>{
    texture.flipY=false;
    texture.channel=1;
    return new T.MeshBasicMaterial({map:texture, color:new T.Color(4,4,4),side:T.DoubleSide});
  };
  const wall=atlasMaterial(walls), column=atlasMaterial(columns);
  // Apply the orthographic paint capture directly to the wall, so all layers
  // share its depth and their Blender stacking order stays fixed during orbit.
  wall.onBeforeCompile=shader=>{
    shader.uniforms.wallPaint={value:paint};
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 wallPosition;')
      .replace('#include <project_vertex>','#include <project_vertex>\nwallPosition=(modelMatrix*vec4(transformed,1.0)).xyz;');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nuniform sampler2D wallPaint; varying vec3 wallPosition;')
      .replace('#include <map_fragment>',`#include <map_fragment>
        vec2 paintUV=(wallPosition.xy-vec2(1.0,3.0))/vec2(20.0,8.0)+0.5;
        vec4 pigment=texture2D(wallPaint,paintUV);
        if(abs(wallPosition.z+26.866)<0.05) {
          diffuseColor.rgb=mix(diffuseColor.rgb,4.0*pigment.rgb,pigment.a);
        }`);
  };
  ceilingMap.channel=2;
  const ceiling=new T.MeshBasicMaterial({map:ceilingMap,color:new T.Color(4,4,4),side:T.DoubleSide});
  let floor;
  root.traverse(mesh=>{
    if(!mesh.isMesh) return;
    let owner=mesh;
    while(owner.parent&&!owner.userData.sourceName)owner=owner.parent;
    const name=owner.userData.sourceName;
    if(mesh.material.name.startsWith('scribb')) {
      mesh.visible=false;
      return;
    }
    if(mesh.material.name==='M_WorkShop_01') {
      mesh.material.transparent=false;
      mesh.material.opacity=1;
      mesh.material.depthWrite=true;
    }
    if(name==='Plane.003'||name==='Plane.010') {
      mesh.updateWorldMatrix(true,false);
      const vertices=mesh.geometry.getAttribute('position');
      const lightUV=new Float32Array(vertices.count*2);
      const p=new T.Vector3();
      for(let i=0;i<vertices.count;i++) {
        p.fromBufferAttribute(vertices,i).applyMatrix4(mesh.matrixWorld);
        lightUV[2*i]=.5+p.x/64;
        lightUV[2*i+1]=.5+p.z/64;
      }
      mesh.geometry.setAttribute('uv2',new T.BufferAttribute(lightUV,2));
      mesh.material=ceiling;
    }
    if(name==='Cube') mesh.material=wall;
    if(/^Cylinder\.0(1[3-9]|2[0-2])$/.test(name)) mesh.material=column;
    if(mesh.material.name==='wet road.001'){
      floor=mesh;
      const mat=mesh.material;
      // The two orthographic captures span a 64 m square centered on the
      // garage. Convert the glTF road's second UV set into that footprint.
      for(const texture of [roadColor,roadRoughness]){
        texture.channel=1;
        texture.flipY=false;
        texture.offset.set(8/64,4.21/64);
        texture.repeat.set(47.65/64,57.56/64);
      }
      roadRoughness.colorSpace=T.NoColorSpace;
      mat.map=roadColor;
      mat.roughnessMap=roadRoughness;
      mat.normalMap=null; // The original asphalt's Bump strength is zero.
      mat.roughness=1;
      floorField.flipY=false;
      floor.userData.floorField=floorField;
      mat.onBeforeCompile=shader=>{
        shader.uniforms.garageFloorIrradiance={value:irradiance};
        shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 floorLightUV;').replace('#include <project_vertex>',`#include <project_vertex>
          vec3 wp=(modelMatrix*vec4(transformed,1.0)).xyz;
          floorLightUV=vec2(wp.x,-wp.z)/64.0+0.5;`);
        shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 floorLightUV; uniform sampler2D garageFloorIrradiance;').replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
          reflectedLight.directDiffuse=vec3(0.);
          reflectedLight.indirectDiffuse=diffuseColor.rgb*texture2D(garageFloorIrradiance,floorLightUV).rgb*4.;`);
      };
    }
    if(owner.userData.isCar) { finishCarMaterial(mesh.material); applyCarProbe(mesh.material); }
  });
  return floor;
}
