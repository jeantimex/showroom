import * as T from 'three';

// The imported car has three dedicated mirror-glass primitives. Use their
// original outlines for drawing and fit a planar capture to each glass face.
export function createCarMirrors(root) {
  root.updateWorldMatrix(true,true);
  const mirrors=[];
  root.traverse(mesh=>{
    if(!mesh.isMesh || mesh.material.name!=='Mirrors') return;
    const geometry=mesh.geometry;
    const positions=geometry.getAttribute('position');
    const vertices=Array.from({length:positions.count},(_,i)=>
      new T.Vector3().fromBufferAttribute(positions,i).applyMatrix4(mesh.matrixWorld));
    const faceNormal=new T.Vector3();
    const normal=new T.Vector3();
    const center=new T.Vector3();
    let area=0;
    const indices=geometry.index?.array;
    for(let i=0;i<(indices?.length ?? vertices.length);i+=3) {
      const [a,b,c]=[0,1,2].map(k=>vertices[indices ? indices[i+k] : i+k]);
      faceNormal.crossVectors(b.clone().sub(a),c.clone().sub(a));
      const weight=faceNormal.length();
      normal.add(faceNormal);
      center.addScaledVector(a,weight).addScaledVector(b,weight).addScaledVector(c,weight);
      area+=weight;
    }
    center.divideScalar(3*area);
    normal.normalize();
    const camera=new T.PerspectiveCamera();
    camera.quaternion.setFromRotationMatrix(new T.Matrix4().lookAt(center,center.clone().add(normal),camera.up));
    const target=new T.WebGLRenderTarget(512,256,{
      type:T.HalfFloatType, generateMipmaps:true, minFilter:T.LinearMipmapLinearFilter
    });
    const projection=new T.Matrix4();
    mesh.material=new T.ShaderMaterial({
      uniforms:{mirrorImage:{value:target.texture},mirrorProjection:{value:projection}},
      vertexShader:`uniform mat4 mirrorProjection; varying vec4 reflected;
        void main(){
          vec4 world=modelMatrix*vec4(position,1.);
          reflected=mirrorProjection*world;
          gl_Position=projectionMatrix*viewMatrix*world;
        }`,
      fragmentShader:`uniform sampler2D mirrorImage; varying vec4 reflected;
        void main(){
          vec2 uv=0.5+0.5*reflected.xy/reflected.w;
          gl_FragColor=vec4(texture2D(mirrorImage,uv).rgb*0.92,1.);
        }`
    });
    mirrors.push({mesh,vertices,normal,center,camera,target,projection});
  });

  const frustum=new T.Frustum(),matrix=new T.Matrix4(),point=new T.Vector3();
  return function updateMirrors(renderer,scene,eye,floor) {
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse));
    const previousTarget=renderer.getRenderTarget();
    const floorMaterial=floor?.mesh.material;
    for(const {mesh} of mirrors) mesh.visible=false;
    // The main view's projected puddle texture is only valid for that camera.
    if(floor) floor.mesh.material=floor.base;
    try {
      for(const {mesh,vertices,center,normal,camera,target,projection} of mirrors) {
        const distance=normal.dot(point.subVectors(eye.position,center));
        if(distance<=.015 || !frustum.intersectsObject(mesh)) continue;
        camera.position.copy(eye.position).addScaledVector(normal,-2*distance);
        camera.updateMatrixWorld();
        camera.near=distance+.002;
        camera.far=distance+140;
        let left=Infinity,right=-Infinity,top=-Infinity,bottom=Infinity;
        for(const vertex of vertices) {
          point.copy(vertex).applyMatrix4(camera.matrixWorldInverse);
          const scale=camera.near/Math.max(.001,-point.z);
          left=Math.min(left,point.x*scale); right=Math.max(right,point.x*scale);
          top=Math.max(top,point.y*scale); bottom=Math.min(bottom,point.y*scale);
        }
        camera.projectionMatrix.makePerspective(left,right,top,bottom,camera.near,camera.far);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
        renderer.setRenderTarget(target);
        renderer.render(scene,camera);
      }
    } finally {
      if(floor) floor.mesh.material=floorMaterial;
      for(const {mesh} of mirrors) mesh.visible=true;
      renderer.setRenderTarget(previousTarget);
    }
  };
}
