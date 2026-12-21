// Use the same physical centres for the visible emitters and floor lighting.
// Evaluate in vehicle space (the showroom car is stationary, facing +Z).
import { Vector3, Vector2 } from 'three'
export function projectorLens(mat, modules) {
  const previous = mat.onBeforeCompile
  mat.defines.PROJECTOR_COUNT = modules.length
  mat.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    shader.uniforms.projectors = {
      value: modules.map(({ origin, radii }) => ({
        center: new Vector3(...origin),
        radii: new Vector2(...radii),
      })),
    }
    shader.fragmentShader =
      `
      struct Lens {vec3 center;vec2 radii;};
      uniform Lens projectors[PROJECTOR_COUNT];
    ` +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `
      #include <emissivemap_fragment>
      vec3 lampPoint=cameraPosition-transpose(mat3(viewMatrix))*vViewPosition;
      lampPoint.x=abs(lampPoint.x);
      float viewAxis=normalize(transpose(mat3(viewMatrix))*vViewPosition).z;
      float aim=pow(max(0.,viewAxis),16.);
      for(int j=0;j<PROJECTOR_COUNT;j++){
        vec3 offset=lampPoint-projectors[j].center;
        float r=length(offset.xy/projectors[j].radii);
        if(abs(offset.z)<.044 && r<1.25){
          float glass=1.-smoothstep(.2,1.,r);
          float hotspot=exp(-8.*r*r);
          // Keep the glass rim reflective even when looking into the beam.
          totalEmissiveRadiance=emissive*(.013+.16*glass+hotspot*(.61+3.6*aim));
        }
      }
    `,
      )
  }
}
