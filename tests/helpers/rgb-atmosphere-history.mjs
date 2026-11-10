import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {restorePreSunlessHostSource,restorePreSunlessAtmosphereWGSL} from './sunless-source-history.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');

/** Reviewed source inverses for old receipts; no runtime or GPU requalification. */
export function restorePreRgbHostSource(path,input) {
  let s=restorePreSunlessHostSource(input);
  if(path==='native/tools/assemble-shaders.mjs'&&s.includes("load('shaders/webgpu/ray-atmosphere-transport.js');")) {
    assert.equal(sha(s),'ea01e33ba31360b730f0691e5a1131df26ef35c5a8dd4810a84bd1b1eb98116f','Unreviewed RGB assembler source');
    s=s.replace("load('shaders/webgpu/ray-atmosphere-transport.js');\n",'');
    assert.equal(sha(s),'1b4456482792778b699e834029d25b81c154cecc06817fdaaa56901f994e60e3');
  }
  if(path==='shaders/webgpu/indirect-sky-continuation.mjs'&&s.includes('const atmosphereType =')) {
    assert.equal(sha(s),'fc32e503ef34a89551dd7476fd9442837b860764a794a3fd776bf9374dad9f34');
    s=s.replace("  const atmosphereType = integral.includes(sig+' -> AtmosphereTransport') ? 'AtmosphereTransport' : 'vec4f';\n",'')
      .replace("sig+' -> '+atmosphereType","sig+' -> vec4f'")
      .replace(".replaceAll('return vec4f(0.0);','return vec2f(0.0);')\n    .replaceAll('return AtmosphereTransport(vec3f(0.0), vec3f(1.0));','return vec2f(0.0);')",
        ".replaceAll('return vec4f(0.0);','return vec2f(0.0);')")
      .replace(".${atmosphereType==='AtmosphereTransport'?'scatter':'rgb'};",'.rgb;');
    assert.equal(sha(s),'a7f4de53bbaecbcce4517f91684ab25edc0df91080fe8ad091999d6531cf7fe9');
  }
  return s;
}

/** Callers MUST authenticate unchanged historical whole-output pins afterward. */
export function restorePreRgbAtmosphereWGSL(input) {
  let s=restorePreSunlessAtmosphereWGSL(input);
  if(!s.includes('AtmosphereTransport'))return s;
  const type='\n// Spectral Beer transmission remains local to a ray, never a scalar opacity.\nstruct AtmosphereTransport {\n  scatter: vec3f,\n  transmission: vec3f,\n}\n';
  if(s.includes(type))s=s.replace(type,'');
  s=s.replaceAll('var color = AtmosphereTransport(vec3f(0.0), vec3f(1.0));','var color = vec4f(0.0);')
    .replaceAll('return AtmosphereTransport(vec3f(0.0), vec3f(1.0));','return vec4f(0.0);')
    .replaceAll('  return AtmosphereTransport(scatter, transView);',
      '  let alpha = 1.0 - clamp(dot(transView, vec3f(0.299, 0.587, 0.114)), 0.0, 1.0);\n  return vec4f(scatter, alpha);')
    .replaceAll('      color = AtmosphereTransport(scatter, transView);',
      '      let alpha = 1.0 - clamp(dot(transView, vec3f(0.299, 0.587, 0.114)), 0.0, 1.0);\n      color = vec4f(scatter, alpha);')
    .replaceAll('-> AtmosphereTransport','-> vec4f')
    .replaceAll('atmosphere: AtmosphereTransport','atmosphere: vec4f')
    .replaceAll('atmosphereLayer: AtmosphereTransport','atmosphereLayer: vec4f')
    .replaceAll('stars * atmosphere.transmission + atmosphere.scatter','stars * (1.0 - atmosphere.a) + atmosphere.rgb')
    .replaceAll('return atmosphere.scatter;','return atmosphere.rgb;')
    .replaceAll('integrateAtmosphereSegmentAt(origin, rd, -1.0, true).scatter','integrateAtmosphereSegmentAt(origin, rd, -1.0, true).rgb')
    .replaceAll('color * atmosphereLayer.transmission + atmosphereLayer.scatter','color * (1.0 - atmosphereLayer.a) + atmosphereLayer.rgb')
    .replaceAll('sceneCol * atm.transmission + atm.scatter','sceneCol * (1.0 - atm.a) + atm.rgb');
  assert.ok(!s.includes('AtmosphereTransport'),'Unreviewed RGB source shape');return s;
}
