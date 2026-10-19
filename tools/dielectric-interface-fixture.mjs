import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {dielectricInterfaceWGSL} from '../shaders/webgpu/dielectric-interface.mjs';
import {dielectricInterfaceCases} from './dielectric-interface-reference.mjs';

export function buildDielectricInterfaceFixture({negative=false}={}) {
  const inputs=[],expected=[],names=[];
  for(const {name,input,expected:r,expectedStatus:status} of dielectricInterfaceCases()) {
    const tangentScale=name==='tiny-angle-high-ratio'?1e9:1;
    const transmitted=status===1?r.transmitted:[0,0,0];
    const reflectance=status===3?0:r.fresnel, transmittance=status===3?0:r.transmittance;
    for(let kind=0;kind<4;kind++) {
      // The generic record harness has a fixed absolute 3e-6 tolerance. Near a
      // critical angle f32 normalization amplifies flux error: scale only flux
      // comparisons to a declared ~3e-5 bound, while energy stays unscaled.
      const value=kind===0?[status,reflectance*.1,transmittance*.1,status===3?0:1]
        :kind===1?[...r.reflected,input.etaIncident/input.etaTransmitted]
        :kind===2?[...transmitted,1]:[...transmitted.map(x=>x*tangentScale),1];
      const row=Array(88).fill(0);
      row.splice(0,16,...input.direction,input.etaIncident,...input.normal,input.etaTransmitted,
        kind,tangentScale,0,0,...value);
      inputs.push(...row.map(Math.fround));expected.push(value);names.push(`${name}/${kind}`);
    }
  }
  const source=negative?dielectricInterfaceWGSL.replace('let sinI2 = dot(tangent, tangent);',
    'let sinI2 = max(0.0, 1.0 - cosI * cosI);'):dielectricInterfaceWGSL;
  if(negative&&source===dielectricInterfaceWGSL)throw Error('Missing negative edit');
  const shader=`
struct Case { d:vec4f, n:vec4f, params:vec4f, expected:vec4f, pad:array<vec4f,18>, }
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> scratch:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
${source}
@compute @workgroup_size(64) fn seed() {}
@compute @workgroup_size(64) fn expand() {}
@compute @workgroup_size(64) fn lighting() {}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&cases)){return;} outputs[2u*id.x]=cases[id.x].expected;
}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&cases)){return;} let c=cases[id.x];
  let h=dielectricInterface(c.d.xyz,c.n.xyz,c.d.w,c.n.w);
  var value=vec4f(f32(h.status),h.fresnel*.1,h.transmittance*.1,h.fresnel+h.transmittance);
  if(c.params.x==1.0){value=vec4f(h.reflected,h.etaRatio);}
  if(c.params.x==2.0){value=vec4f(h.transmitted,1.0);}
  if(c.params.x==3.0){value=vec4f(h.transmitted*c.params.y,1.0);}
  outputs[2u*id.x+1u]=value;
}`;
  return {format:'direct-continuation-probe-v2',input_stride:352,record_stride:816,shader,inputs,expected,names,negative};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const [output,flag,...extra]=process.argv.slice(2);
  if(!output||extra.length||(flag&&flag!=='--cosine-negative'))throw Error('Usage: dielectric-interface-fixture.mjs <fresh.json> [--cosine-negative]');
  const fixture=buildDielectricInterfaceFixture({negative:!!flag});
  writeFileSync(resolve(output),JSON.stringify(fixture),{flag:'wx'});console.log(JSON.stringify({cases:fixture.names.length,negative:fixture.negative}));
}


