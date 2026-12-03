import * as T from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export async function createDisplay(renderer, assetURL) {
  const response = await fetch(assetURL);
  if (!response.ok) throw new Error('色彩配置加载失败');
  const data = new Uint8Array(await response.arrayBuffer());
  const lut = new T.Data3DTexture(data, 48, 48, 48);
  lut.format = T.RGBAFormat;
  lut.minFilter = lut.magFilter = T.LinearFilter;
  lut.unpackAlignment = 1;
  lut.needsUpdate = true;
  const gl = renderer.getContext();
  const counts = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES);
  const samples = Math.max(0, ...Array.from(counts).filter(count => count <= 4));
  const target = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples });
  const bloom = new UnrealBloomPass(new T.Vector2(1, 1), 0.12, 0.32, 2.0);
  // Detect edges in the final Filmic image, including highlights within a surface.
  const filmicFrame = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const antialias = new SMAAPass(1, 1);
  antialias.renderToScreen = true;
  await Promise.all([antialias.areaTexture.image.decode(), antialias.searchTexture.image.decode()]);
  antialias.areaTexture.needsUpdate = antialias.searchTexture.needsUpdate = true;
  const pass = new FullScreenQuad(new T.ShaderMaterial({
    glslVersion: T.GLSL3, depthTest: false, depthWrite: false,
    uniforms: { frame: {value: target.texture}, filmic: {value: lut}, exposure: {value: 1}, cinema: {value: false} },
    vertexShader: 'out vec2 uvScreen; void main(){ uvScreen=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: `precision highp sampler3D;
      uniform sampler2D frame; uniform sampler3D filmic; uniform float exposure; uniform bool cinema;
      in vec2 uvScreen; out vec4 result;
      void main() {
        vec3 hdr = max(texture(frame, uvScreen).rgb * exposure, vec3(0.0));
        vec3 index = clamp(log(1.0 + hdr * 256.0) / log(65537.0), 0.0, 1.0);
        vec3 color = texture(filmic, (index * 47.0 + 0.5) / 48.0).rgb;
        if (cinema) {
          float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
          float shadow = 1.0 - smoothstep(0.08, 0.58, luma);
          float light = smoothstep(0.35, 0.85, luma);
          color = mix(vec3(luma), color, 0.92);
          color *= vec3(1.0) + shadow * vec3(-0.13, 0.045, 0.10)
                             + light * vec3(0.045, 0.005, -0.065);
          vec2 radius = (uvScreen - 0.5) * 2.0;
          color *= 1.0 - 0.12 * smoothstep(0.2, 1.8, dot(radius, radius));
        }
        result = vec4(color, 1.0);
      }`
  }));
  return {
    resize(w, h) {
      target.setSize(w, h);
      bloom.setSize(Math.max(32, Math.ceil(w / 2)), Math.max(32, Math.ceil(h / 2)));
      filmicFrame.setSize(w, h);
      antialias.setSize(w, h);
    },
    draw(scene, camera, exposure = 1, cinematic = false) {
      pass.material.uniforms.exposure.value = exposure;
      pass.material.uniforms.cinema.value = cinematic;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      if (cinematic) bloom.render(renderer, null, target);
      renderer.setRenderTarget(filmicFrame);
      pass.render(renderer);
      antialias.render(renderer, null, filmicFrame);
    }
  };
}
