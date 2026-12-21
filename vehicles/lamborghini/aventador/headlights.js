// The export has no UVs on either emitter. Register a lens coordinate system
// at each of the seven hexagonal cups and measure the guide in metres.
import { BufferAttribute, Vector3 } from 'three'

const cups = [
  [580, 601],
  [590, 580],
  [599, 558],
  [617, 613],
  [627, 591],
  [636, 570],
  [646, 549],
]
export function fitHeadlights(root) {
  root.updateMatrixWorld(true)
  for (const name of ['Object_104', 'Object_122']) {
    const mesh = root.getObjectByName(name)
    if (mesh?.material.name !== 'lamp_front_emitter') continue
    const mat = mesh.material
    mat.color.set(0x46515d)
    mat.metalness = 0.58
    mat.roughness = 0.19
    mat.defines.AVENTADOR_OPTICS = 1
    mat.onBeforeCompile = optics
    const g = mesh.geometry
    const pos = g.attributes.position
    const coords = new Float32Array(pos.count * 3)
    const p = new Vector3()
    const rings = new Map()
    const inv = mesh.matrixWorld.clone().invert()
    const xyz = new Float32Array(coords.length)
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
      if (name === 'Object_104') {
        const x = Math.abs(p.x + 0.00047) * 1000,
          y = p.y * 1000
        const distance = ([a, b]) => (x - a) ** 2 + (y - b) ** 2
        const center = cups.reduce((a, b) => (distance(a) < distance(b) ? a : b))
        coords.set([(x - center[0]) / 10, (y - center[1]) / 10, 0], i * 3)
        // Bring the inner lower cup clear of the intersecting black housing.
        if (cups.indexOf(center) < 3) {
          p.x += Math.sign(p.x) * 0.011
          p.y += 0.005
        }
        const key = Math.sign(p.x) * (cups.indexOf(center) + 1)
        if (!rings.has(key)) rings.set(key, new Map())
        rings
          .get(key)
          .set(p.toArray().join(','), { i, z: p.z, x: coords[i * 3], y: coords[i * 3 + 1] })
        p.applyMatrix4(inv).toArray(xyz, 3 * i)
      } else coords.set([0, 0, p.z + 0.4 * p.y - 0.35 * Math.abs(p.x)], 3 * i)
    }
    if (name === 'Object_104') {
      // Close each open cup with its recessed diffuser, preserving AO vertex order.
      const indices = Array.from(g.index.array)
      for (const [key, ring] of rings) {
        const front = [...ring.values()].sort((a, b) => b.z - a.z).slice(0, 12)
        const inner = front
          .sort((a, b) => a.x * a.x + a.y * a.y - (b.x * b.x + b.y * b.y))
          .slice(0, 6)
        inner.sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x))
        for (let j = 2; j < 6; j++) {
          const tri = [inner[0].i, inner[j - 1].i, inner[j].i]
          if (key < 0) tri.reverse()
          indices.push(...tri)
        }
      }
      g.setIndex(indices)
      g.setAttribute('position', new BufferAttribute(xyz, 3))
      g.computeBoundingBox()
      g.computeBoundingSphere()
    }
    g.setAttribute('optic', new BufferAttribute(coords, 3))
  }
}

function optics(s) {
  s.vertexShader =
    'attribute vec3 optic; varying vec3 vOptic;\n' +
    s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvOptic=optic;')
  s.fragmentShader =
    'varying vec3 vOptic;\n' +
    s.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `
    #include <emissivemap_fragment>
    float facingLens=abs(dot(normal,normalize(vViewPosition)));
    float radiusLens=length(vOptic.xy);
    // Filter the fine prism pitch before it falls below a screen pixel.
    float pitch=vOptic.z*370.;
    float prism=cos(pitch*6.283185)* (1.-smoothstep(.18,.5,fwidth(pitch)));
    float rings=cos(radiusLens*52.)*(1.-smoothstep(.025,.065,fwidth(radiusLens)));
    if(vOptic.z>0.){
      float edge=smoothstep(.28,.94,facingLens);
      totalEmissiveRadiance*=vec3(.91,.97,1.)*(.17+edge*(.74+.085*prism));
    }else{
      float core=1.-smoothstep(.2,.59,radiusLens);
      float rim=smoothstep(.67,.8,radiusLens);
      float cup=.63+.18*rings+.16*facingLens;
      totalEmissiveRadiance*=mix(cup+core*1.1,.075+.26*facingLens,rim);
    }
  `,
    )
}
