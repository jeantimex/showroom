// Render ambient occlusion and bloom to separate targets. The final composite controls how each
// contributes to the display.
import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { GTAOShader, generateMagicSquareNoise } from 'three/addons/shaders/GTAOShader.js'

export function occlusionPass(depth) {
  const buffer = new T.WebGLRenderTarget(1, 1, { depthBuffer: false, format: T.RedFormat })
  const u = T.UniformsUtils.clone(GTAOShader.uniforms)
  u.turn = { value: 0 }
  u.tNoise.value = generateMagicSquareNoise()
  u.tDepth.value = depth
  u.radius.value = 0.42
  u.distanceExponent.value = 1.4
  u.distanceFallOff.value = 0.6
  u.thickness.value = 1.2
  u.scale.value = 1.15
  const quad = new FullScreenQuad(
    new T.ShaderMaterial({
      ...GTAOShader,
      uniforms: u,
      // Turn the ray pattern on each stationary sample. Reusing one pattern
      // would leave its grid visible in soft contact shadows on the floor.
      fragmentShader:
        'uniform float turn;\n' +
        GTAOShader.fragmentShader.replace(
          'vec3 randomVec = noiseTexel.xyz * 2.0 - 1.0;',
          `
          vec3 randomVec = noiseTexel.xyz * 2.0 - 1.0;
          float angle0 = 6.2831853 * turn;
          randomVec.xy = mat2(cos(angle0), sin(angle0), -sin(angle0), cos(angle0)) * randomVec.xy;
          noiseTexel.w = fract(noiseTexel.w + turn);
        `,
        ),
      depthTest: false,
      depthWrite: false,
      defines: { ...GTAOShader.defines, NORMAL_VECTOR_TYPE: 0 },
    }),
  )
  return {
    texture: buffer.texture,
    dispose() {
      buffer.dispose()
      u.tNoise.value.dispose()
      quad.material.dispose()
      quad.dispose()
    },
    render(renderer, camera, size, index) {
      u.turn.value = (index * 0.618034) % 1
      const w = Math.ceil(size.x / 2),
        h = Math.ceil(size.y / 2)
      buffer.setSize(w, h)
      u.resolution.value.set(w, h)
      u.cameraProjectionMatrix.value.copy(camera.projectionMatrix)
      u.cameraProjectionMatrixInverse.value.copy(camera.projectionMatrixInverse)
      u.cameraNear.value = camera.near
      u.cameraFar.value = camera.far
      renderer.setRenderTarget(buffer)
      quad.render(renderer)
    },
  }
}

// Threshold individual HDR samples before filtering. A narrow bright lamp
// should contribute light even when its surroundings are nearly black.
export function bloomPass(type) {
  const weights = [1, 0.9, 0.8, 0.6, 0.45, 0.3, 0.2].map(
    (x) => 0.7 * T.MathUtils.lerp(x, 1.2 - x, 0.62),
  )
  const buffer = () => new T.WebGLRenderTarget(1, 1, { depthBuffer: false, type })
  const down = weights.map(buffer),
    up = weights.slice(1).map(buffer)
  const uniforms = {
    src: { value: null },
    fine: { value: null },
    stepUV: { value: new T.Vector2() },
    threshold: { value: 1.4 },
    first: { value: false },
    gain: { value: new T.Vector2() },
  }
  const quad = (fragmentShader) =>
    new FullScreenQuad(
      new T.ShaderMaterial({
        uniforms,
        depthWrite: false,
        depthTest: false,
        vertexShader: 'varying vec2 v; void main(){v=uv; gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader:
          `varying vec2 v; uniform vec2 stepUV; uniform sampler2D src;` + fragmentShader,
      }),
    )
  const reduce = quad(`
    uniform float threshold;
    uniform bool first;
    vec3 tap(float x,float y){
      vec3 c=textureLod(src,v+vec2(x,y)*stepUV,0.).rgb;
      if(!first)return c;
      c=min(c,vec3(24.));
      float peak=max(c.r,max(c.g,c.b));
      float d=peak-threshold;
      float soft=clamp(d+.6,0.,1.2);
      return c*(max(d,soft*soft/2.4)/max(peak,.0001));
    }
    void main(){
      vec3 sum=vec3(0.);
      for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
        float w=(i==0?2.:1.)*(j==0?2.:1.);
        sum+=tap(float(i),float(j))*w/32.;
      }
      sum+=(tap(-.5,-.5)+tap(-.5,.5)+tap(.5,-.5)+tap(.5,.5))*.125;
      gl_FragColor=vec4(sum,1.);
    }`)
  const expand = quad(`
    uniform vec2 gain;
    uniform sampler2D fine;
    void main(){
      vec3 sum=vec3(0.);
      for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
        float w=(i==0?2.:1.)*(j==0?2.:1.);
        sum+=texture2D(src,v+vec2(i,j)*stepUV).rgb*w/16.;
      }
      gl_FragColor=vec4(texture2D(fine,v).rgb*gain.x+sum*gain.y,1.);
    }`)
  return {
    texture: up[0].texture,
    dispose() {
      for (const rt of [...down, ...up]) rt.dispose()
      for (const pass of [reduce, expand]) {
        pass.material.dispose()
        pass.dispose()
      }
    },
    render(renderer, input, night, levels = down.length) {
      uniforms.threshold.value = night ? 1.6 : 1.4
      let source = input
      for (let i = 0; i < levels; i++) {
        const dest = down[i]
        const divisor = i === 0 ? 4 : 2
        dest.setSize(
          Math.max(1, Math.floor(source.width / divisor)),
          Math.max(1, Math.floor(source.height / divisor)),
        )
        uniforms.stepUV.value.set(1 / dest.width, 1 / dest.height)
        uniforms.first.value = i === 0
        uniforms.src.value = source.texture
        renderer.setRenderTarget(dest)
        reduce.render(renderer)
        source = dest
      }
      for (let i = levels - 2; i >= 0; i--) {
        const dest = up[i]
        dest.setSize(down[i].width, down[i].height)
        uniforms.stepUV.value.set(1.5 / source.width, 1.5 / source.height)
        uniforms.gain.value.set(weights[i], i === levels - 2 ? weights[i + 1] : 1)
        uniforms.src.value = source.texture
        uniforms.fine.value = down[i].texture
        renderer.setRenderTarget(dest)
        expand.render(renderer)
        source = dest
      }
    },
  }
}
