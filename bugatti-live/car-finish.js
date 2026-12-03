import { FrontSide } from 'three';

const finished = new WeakSet();

// Match the source Cycles shader families at the material boundary. Atlas masks
// stay attached so lamp and interior emission use the artist's exact UVs.
export function finishCarMaterial(m) {
  if (!m?.isMeshStandardMaterial || finished.has(m)) return;
  finished.add(m);
  // Interior upholstery, badges and grille holes use binary atlas cutouts.
  // Render them in the opaque depth pass before blending any window shells.
  if (m.transparent && !['GlassClear','GlassRed','Window'].includes(m.name)) {
    m.transparent=false;
    m.alphaTest=.35;
    m.depthWrite=true;
  }
  // In the Cycles render the roof shadows the upholstery and the body shades
  // the wheel wells. The real-time light outside the cabin has no ray shadows.
  const cabin = m.name.startsWith('CSR2_Interior') || ['bottons','miter'].includes(m.name);
  if (cabin) {
    m.color.multiplyScalar(.28);
    m.emissiveIntensity*=.12;
    m.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        reflectedLight.directDiffuse *= 0.12;
        reflectedLight.directSpecular *= 0.15;
        reflectedLight.indirectSpecular *= 0.38;
      `);
    };
    m.customProgramCacheKey=()=>'garage-shadowed-cabin';
  }
  const wheel = m.name.startsWith('CSR2_Wheel') || m.name.startsWith('CSR2_Calliper');
  if (wheel || ['CSR2_Coloured','CSR2_Carbon1','CSR2_Grille1','CSR2_Grille2','CSR2_Grille3'].includes(m.name)) {
    // A probe captured with the car hidden sees the entire bright floor.
    // Attenuate that mirror lobe under the wheel arches and along the sills.
    m.onBeforeCompile=shader=>{
      shader.vertexShader=shader.vertexShader.replace('#include <common>',
        '#include <common>\nvarying float garagePaintHeight;')
        .replace('#include <project_vertex>', '#include <project_vertex>\ngaragePaintHeight=(modelMatrix*vec4(transformed,1.)).y;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>',
        '#include <common>\nvarying float garagePaintHeight;')
        .replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
          float garageOcclusion = ${wheel ? '0.19' : 'mix(.20,1.,smoothstep(.20,1.0,garagePaintHeight))'};
          reflectedLight.indirectSpecular *= garageOcclusion;
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect *= garageOcclusion;
          #endif
        `);
    };
    m.customProgramCacheKey=()=>wheel?'garage-wheel-occlusion':'garage-sill-occlusion';
  }
  switch (m.name) {
    case 'CSR2_CarPaint':
      // The orange stripe uses a tinted glossy BSDF in the original blend.
      m.color.setRGB(.98,.082,.002);
      m.metalness=.47;
      m.roughness=.17;
      m.sheen=0;
      m.clearcoat=.20;
      m.clearcoatRoughness=.09;
      m.specularColor.setRGB(1,.15,.018);
      m.specularIntensity=1;
      break;
    case 'CSR2_Coloured':
      m.color.setRGB(.0024,.0033,.0044);
      m.metalness=.12;
      m.roughness=.22;
      m.clearcoat=.70;
      m.clearcoatRoughness=.059;
      break;
    case 'CSR2_Carbon1':
      m.color.setRGB(.54,.55,.56);
      m.metalness=.28;
      m.specularIntensity=.52;
      break;
    case 'Window':
      // There are independent inner and outer glass shells on this car.
      m.map=null;
      m.color.setRGB(.004,.007,.011);
      m.opacity=.91;
      m.side=FrontSide;
      m.depthWrite=false;
      m.clearcoat=.78;
      m.clearcoatRoughness=.045;
      m.specularIntensity=.65;
      break;
    case 'CSR2_Wheel1A_Rim':
      m.color.setRGB(.17,.19,.22);
      m.metalness=.56;
      m.roughness=.38;
      m.specularIntensity=.32;
      break;
    case 'CSR2_Wheel1A_Rotor':
      m.color.setRGB(.18,.18,.18);
      m.roughness=.55;
      m.specularIntensity=.24;
      break;
    case 'CSR2_Wheel1A_Tire':
      m.color.setRGB(.35,.35,.35);
      m.roughnessMap=null;
      m.roughness=.8;
      m.specularIntensity=.19;
      break;
    case 'brake park light':
      m.emissive.setRGB(1,.002,.001);
      m.emissiveIntensity=3;
      break;
    case 'GlassRed':
      m.color.setRGB(.18,.0006,.0003);
      m.emissive.setRGB(.035,.00015,0);
      m.clearcoat=.06;
      m.specularIntensity=.1;
      m.opacity=.81;
      m.depthWrite=false;
      break;
  }
  m.needsUpdate=true;
}
