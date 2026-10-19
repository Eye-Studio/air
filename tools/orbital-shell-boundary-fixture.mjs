import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {orbitalShellBoundaryWGSL} from '../shaders/webgpu/orbital-shell-boundary.mjs';
import {referenceOrbitalShellBoundary, orbitalShellBoundaryCases} from './orbital-shell-reference.mjs';

export function buildOrbitalShellBoundaryFixture({negative = false, profileBudgetNegative = false} = {}) {
  if (negative && profileBudgetNegative) throw Error('Choose one negative control');
  const inputs = [], expected = [], names = [];
  for (const c of orbitalShellBoundaryCases()) {
    const oracle = referenceOrbitalShellBoundary(c);
    const status = c.expectedStatus ?? (oracle ? 1 : 0);
    if (status === 1 && !oracle) throw Error(`No independent root: ${c.name}`);
    for (const component of [0, 1]) {
      const feature = c.feature === 'inner' ? 1 : 2;
      const value = component === 0
        ? [status, status === 1 ? oracle.t * 0.01 : 0, status === 1 ? feature : 0, 1]
        : [...(status === 1 ? oracle.normal : [0,0,0]), 1];
      const row = Array(88).fill(0);
      row.splice(0, 20, ...c.origin, c.tMin, ...c.direction, c.tMax,
        c.majorRadius, c.radius, feature, component, ...value, status,0,0,0);
      inputs.push(...row.map(Math.fround)); expected.push(value); names.push(`${c.name}/${component === 0 ? 'status-distance' : 'normal'}`);
    }
  }
  let source = negative ? orbitalShellBoundaryWGSL.replace(
    'var lo = tMin;', 'var lo = max(tMin, 0.05);') : orbitalShellBoundaryWGSL;
  if(profileBudgetNegative) source=source.replace('* max(radius, radialBudget + abs(o.y) + reach);',
    '* max(radius, profile0 + tMax);');
  if (negative && source === orbitalShellBoundaryWGSL) throw Error('Negative control not applied');
  if (profileBudgetNegative && source === orbitalShellBoundaryWGSL) throw Error('Budget negative not applied');
  const shader = `
struct Case { o: vec4f, d: vec4f, params: vec4f, expected: vec4f, status: vec4f, pad: array<vec4f,17>, }
@group(0) @binding(0) var<storage,read> cases: array<Case>;
@group(0) @binding(1) var<storage,read_write> scratch: array<vec4f>;
@group(0) @binding(2) var<storage,read_write> outputs: array<vec4f>;
${source}
@compute @workgroup_size(64) fn seed() {}
@compute @workgroup_size(64) fn expand() {}
@compute @workgroup_size(64) fn lighting() {}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x >= arrayLength(&cases)) { return; }
  outputs[2u*gid.x] = cases[gid.x].expected;
}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x >= arrayLength(&cases)) { return; }
  let c = cases[gid.x];
  let h = orbitalShellBoundaryLocal(c.o.xyz,c.d.xyz,c.params.x,c.params.y,u32(c.params.z),c.o.w,c.d.w);
  var value = vec4f(f32(h.status),h.t * 0.01,f32(h.feature),1.0);
  if(h.status == ORBITAL_SHELL_HIT) {
    let actualError = abs(h.t - c.expected.y * 100.0);
    if(c.params.w == 0.0 && (!(h.error > 0.0 && h.error < 0.005) || actualError > h.error)) { value.w = 0.0; }
  }
  if(c.params.w == 1.0) { value = vec4f(h.normal,1.0); }
  outputs[2u*gid.x+1u] = value;
}
`;
  return {format:'direct-continuation-probe-v2',input_stride:352,record_stride:816,
    shader,inputs,expected,names,negative,profileBudgetNegative,
    sourceSha256:createHash('sha256').update(orbitalShellBoundaryWGSL).digest('hex'),
    scope:'Actual near-wall kernel; distance output scaled by 0.01 gives fixed probe tolerance about 0.3mm. Normals/explicit status checked separately; not whole-orbit or image acceptance.'};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [output, flag, ...extra] = process.argv.slice(2);
  if (!output || extra.length || (flag && !['--legacy-cutoff-negative','--profile-budget-negative'].includes(flag))) throw Error('Usage: orbital-shell-boundary-fixture.mjs <fresh.json> [--legacy-cutoff-negative|--profile-budget-negative]');
  const fixture=buildOrbitalShellBoundaryFixture({negative:flag==='--legacy-cutoff-negative',profileBudgetNegative:flag==='--profile-budget-negative'});
  writeFileSync(resolve(output),JSON.stringify(fixture),{flag:'wx'});
  console.log(JSON.stringify({cases:fixture.names.length,negative:fixture.negative,profileBudgetNegative:fixture.profileBudgetNegative,sourceSha256:fixture.sourceSha256}));
}


