// Blend the two filtered daylight probes into a temporary cube during a fade.
import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

export function probeBlend(renderer) {
  let target
  function reset() {
    target?.dispose()
    target = undefined
    quad.material.uniforms.day.value = quad.material.uniforms.sun.value = null
  }
  const quad = new FullScreenQuad(
    new T.ShaderMaterial({
      uniforms: {
        day: { value: null },
        sun: { value: null },
        amount: { value: 0 },
        face: { value: 0 },
        level: { value: 0 },
        size: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `
      uniform samplerCube day,sun;
      uniform float amount,level,size;
      uniform int face;
      void main(){
        // Direction through the centre of this texel, so filtering returns it unchanged.
        vec2 p=2.*gl_FragCoord.xy/size-1.;
        vec3 d=face==0?vec3(1.,-p.y,-p.x):face==1?vec3(-1.,-p.y,p.x):
          face==2?vec3(p.x,1.,p.y):face==3?vec3(p.x,-1.,-p.y):
          face==4?vec3(p.x,-p.y,1.):vec3(-p.x,-p.y,-1.);
        gl_FragColor=mix(textureLod(day,d,level),textureLod(sun,d,level),amount);
      }`,
    }),
  )
  return {
    reset,
    draw(day, sun, amount) {
      if (!target) {
        const { type, colorSpace, minFilter, mipmaps } = day.texture
        target = new T.WebGLCubeRenderTarget(day.width, {
          type,
          colorSpace,
          minFilter,
          generateMipmaps: false,
          depthBuffer: false,
        })
        target.texture.isPMREMTexture = true
        target.texture.mipmaps = mipmaps.slice()
      }
      const { uniforms } = quad.material
      uniforms.day.value = day.texture
      uniforms.sun.value = sun.texture
      uniforms.amount.value = amount
      const previous = renderer.getRenderTarget(),
        clear = renderer.autoClear,
        viewport = target.viewport.clone()
      renderer.autoClear = false
      try {
        for (let level = 0; level < target.texture.mipmaps.length; level++) {
          const size = target.width >> level
          uniforms.level.value = level
          uniforms.size.value = size
          target.viewport.set(0, 0, size, size)
          for (let face = 0; face < 6; face++) {
            uniforms.face.value = face
            renderer.setRenderTarget(target, face, level)
            quad.render(renderer)
          }
        }
      } finally {
        target.viewport.copy(viewport)
        renderer.setRenderTarget(previous)
        renderer.autoClear = clear
      }
      return target.texture
    },
    dispose() {
      reset()
      quad.material.dispose()
      quad.dispose()
    },
  }
}
