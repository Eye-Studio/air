import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=s=>createHash('sha256').update(s).digest('hex');
const pins={
  'rhi/webgpu-uniforms.js':['8fa4d2e5bb0ef0a769d58921b849a693d67ae64c94e5a7ce126539dae4cffc70','01b44d783c65cd223ea67ff53371f5255f2c6ff4dae7578277b22aaffca0751c'],
  'native/src/gfx/uniforms.rs':['e51fffa4738216d62733355b2fb2939e06f8d7a2c1cfbf283f267be43dfe6263','215b760637413ab0ca7b6428becea50d3ca2a8d91c47bb40fee93ddb11f931a5'],
  'engine/render/sky-indirect-frame.mjs':['d87ba351cb66b8fb2edeecef741fff5cc8e9454b4c34506545f0ad86f8f74876','99715f93357191eb8cf6ba074a9bb0c6d62edb2c220a29e10b1c8915e0b1a916'],
};

/** Exact historical packet-source inverse, never a runtime/GPU requalification. */
export function restoreSolarPacketSource(path,input) {
  let s=input.toString().replaceAll('\r\n','\n');const pair=pins[path];
  if(!pair||sha(s)===pair[0])return s;
  const markers={
    'rhi/webgpu-uniforms.js':'frame.enableSun > 0.5 ? frame.sunIntensity : 0',
    'native/src/gfx/uniforms.rs':'mod solar_packet_tests {',
    'engine/render/sky-indirect-frame.mjs':'s.sunEnabled?s.sunIntensity:0',
  };
  if(!s.includes(markers[path]))return s;
  assert.equal(sha(s),pair[1],'Unreviewed solar packet source: '+path);
  if(path==='rhi/webgpu-uniforms.js')s=s.replace(
    '    // Source enable applies to every transport consumer, including atmosphere.\n    uniformData[43] = frame.enableSun > 0.5 ? frame.sunIntensity : 0;',
    '    uniformData[43] = frame.sunIntensity;');
  if(path==='engine/render/sky-indirect-frame.mjs')s=s.replace('s.sunEnabled?s.sunIntensity:0','s.sunIntensity');
  if(path==='native/src/gfx/uniforms.rs') {
    const start=s.indexOf('#[cfg(test)]\nmod solar_packet_tests {'),end=s.indexOf('#[derive(Clone)]\npub struct PostCameraState',start);
    assert.ok(start>=0&&end>start);s=s.slice(0,start)+s.slice(end);
    s=s.replace('vector(\n                frame.sun_dir,\n                if frame.enable_sun > 0.5 {\n                    frame.sun_intensity\n                } else {\n                    0.0\n                },\n            )','vector(frame.sun_dir, frame.sun_intensity)');
  }
  assert.equal(sha(s),pair[0]);return s;
}
