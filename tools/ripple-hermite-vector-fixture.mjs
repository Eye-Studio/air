import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rippleHermiteWgslSource, sampleRippleHermiteCell } from '../engine/water/ripple-hermite.mjs';

export function buildHermiteVectorFixture(negative = false) {
  const input = [], expected = [];
  const count = 512;
  for (let i = 0; i < count; i++) {
    const spacing = [Math.fround(0.04 + (i % 9) * 0.02), Math.fround(0.05 + (i % 7) * 0.03)];
    const uv = [Math.fround((i % 17) / 16), Math.fround((Math.floor(i / 17) % 17) / 16)];
    const jets = Array.from({ length: 4 }, (_, corner) => Array.from({ length: 4 }, (_, channel) =>
      Math.fround(Math.sin((i + 1) * (corner + 3) * (channel + 7)) * [0.03, 0.1, 0.2, 0.3][channel])));
    input.push(...jets.flat(), ...spacing, ...uv);
    const sample = sampleRippleHermiteCell(jets, spacing, uv);
    expected.push(sample.height, sample.dx, sample.dz, 0);
  }
  let helper = rippleHermiteWgslSource('GpuHermite');
  if (negative) helper = helper.replace('dot(rows,dbz)/sz', 'dot(rows,dbz)/sx');
  const shader = `${helper}
@group(0) @binding(0) var<storage,read> inputs:array<f32>;
@group(0) @binding(3) var<storage,read_write> outputs:array<f32>;
@compute @workgroup_size(64) fn hermiteMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x>=${count}u){return;}
  let b=gid.x*20u;
  let jets=array<vec4f,4>(
    vec4f(inputs[b],inputs[b+1u],inputs[b+2u],inputs[b+3u]),
    vec4f(inputs[b+4u],inputs[b+5u],inputs[b+6u],inputs[b+7u]),
    vec4f(inputs[b+8u],inputs[b+9u],inputs[b+10u],inputs[b+11u]),
    vec4f(inputs[b+12u],inputs[b+13u],inputs[b+14u],inputs[b+15u]));
  let sample=GpuHermiteCell(jets,vec2f(inputs[b+16u],inputs[b+17u]),vec2f(inputs[b+18u],inputs[b+19u]));
  let o=gid.x*4u;
  outputs[o]=sample.x;outputs[o+1u]=sample.y;outputs[o+2u]=sample.z;outputs[o+3u]=0.0;
}`;
  const values=Float32Array.from(input);
  return { shader, fixture:{entry_point:'hermiteMain',absolute_tolerance:1e-6,relative_tolerance:0,
    cases:[{name:'rectangular-arbitrary-jet-polynomials',bindings:[[...new Uint32Array(values.buffer)],[0],[0,0,0,0]],
      expected,dispatch:[count/64,1,1]}]} };
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const output=process.argv[2]; if(!output)throw new Error('Expected fresh output prefix');
  const result=buildHermiteVectorFixture(process.argv.includes('--negative'));
  writeFileSync(output+'.wgsl',result.shader,{flag:'wx'});
  writeFileSync(output+'.json',JSON.stringify(result.fixture),{flag:'wx'});
}
