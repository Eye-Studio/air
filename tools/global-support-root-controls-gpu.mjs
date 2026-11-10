import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { useGlobalSupportStep } from '../shaders/webgpu/global-support-step.mjs';
import { runNumericGpuFixture } from './indirect-energy-gpu.mjs';

export function compareRootControls(values) {
  if (values.length !== 64 || !values.every(Number.isFinite)) return false;
  const roots = [5, 4, 2.75, 5, -1, 5, .01, -1];
  let savings = 0;
  for (let i = 0; i < 8; i++) {
    const [a, b, fa, fb, ac, bc, tag, ready] = values.slice(i * 8, i * 8 + 8);
    if (tag !== i || ready !== 1) return false;
    if (roots[i] < 0) { if (a !== -1 || b !== -1) return false; }
    else {
      const tolerance = i === 3 ? 1.001 : .051;
      if (a < roots[i] - tolerance || a > roots[i] + .001
        || b < roots[i] - tolerance || b > roots[i] + .001
        || Math.abs(fa) > .05001 || Math.abs(fb) > .05001) return false;
    }
    if (i === 5 && a !== b) return false;
    if (i < 5 && ac > bc) savings++;
  }
  return savings >= 4;
}

export async function buildRootControls() {
  const h = await loadRayTransport('specular'), range = h.builder.functionRange;
  const archive = await readFile(new URL('../docs/evidence/all-global-support-step-20261110/qualification.zip', import.meta.url));
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash(archive), 'c1bdd2a510571f9163b5516dd18d260b077ef1c0642f718373617d7175a6fa8b');
  const files = unzipSync(archive), index = JSON.parse(Buffer.from(files['index.json']));
  const pin = index.entries['probe/single-point-v3-specularSolarLighting.wgsl'];
  const originalBytes = Buffer.from(files['blobs/' + pin.sha256]);
  assert.equal(originalBytes.length, pin.bytes); assert.equal(hash(originalBytes), pin.sha256);
  const raw = originalBytes.toString();
  const original = range(raw, 'intersectGlobalReliefDistance').text;
  const changed = range(useGlobalSupportStep(raw, range), 'intersectGlobalReliefDistance').text;
  const source = `
@group(0) @binding(0) var<storage,read_write> results: array<vec4f>;
var<private> globalRelief: array<f32,16>;
var<private> scenario: u32;
var<private> calls: u32;
const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;
fn globalReliefEnabled() -> bool { return scenario != 7u; }
fn uGravityBodyRadius() -> f32 { return 6371000.0; }
fn uCamPos() -> vec3f { return vec3f(0.0); }
fn uBodyCenter() -> vec3f { return vec3f(0.0,-6371000.0,0.0); }
fn uCameraHeight() -> f32 { return 0.0; }
fn intersectGravityBodyShellRange(ro:vec3f, rd:vec3f, radius:f32) -> vec2f { return vec2f(0.01,10.0); }
fn controlField(x:f32) -> f32 {
  if (scenario == 0u || scenario == 7u) { return 5.0-x; }
  if (scenario == 1u) { return abs(x-5.0)-1.0; }
  if (scenario == 2u) { return min(abs(x-3.0)-0.25,abs(x-7.0)-0.5); }
  if (scenario == 3u) { return (x-5.0)*(x-5.0)/20.0; }
  if (scenario == 4u) { return 1.0; }
  if (scenario == 5u) { return x-5.0; }
  return 0.025;
}
fn globalReliefTraceSample(pos:vec3f, rd:vec3f, tangentSpeed:f32) -> vec4f {
  calls += 1u;
  return vec4f(controlField(pos.x),8.0,0.02,1.0);
}
${original.replace('fn intersectGlobalReliefDistance(', 'fn referenceRoot(')}
${changed.replace('fn intersectGlobalReliefDistance(', 'fn candidateRoot(')}
@compute @workgroup_size(1) fn checkMain(@builtin(global_invocation_id) id:vec3u) {
  if (id.x >= 8u) { return; }
  scenario=id.x; globalRelief[4]=-10000.0; globalRelief[5]=10000.0; globalRelief[6]=8.0;
  calls=0u;
  let a=referenceRoot(vec3f(0.0),vec3f(1.0,0.0,0.0),0.01,10.0);
  let ac=calls; calls=0u;
  let b=candidateRoot(vec3f(0.0),vec3f(1.0,0.0,0.0),0.01,10.0);
  results[id.x*2u]=vec4f(a,b,select(0.0,controlField(a),a>=0.0),select(0.0,controlField(b),b>=0.0));
  results[id.x*2u+1u]=vec4f(f32(ac),f32(calls),f32(id.x),1.0);
}
`;
  const mutant = source.replace('rate = globalSupportRate;', 'rate = 0.01;');
  assert.notEqual(source, mutant);
  return { source, mutant, floatCount: 64, compare: compareRootControls,
    controlName: 'unsafe-small-global-rate', scope: 'Actual root-loop arithmetic with controlled Lipschitz fields, not real geography or portable first-root proof' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [dawn, out] = process.argv.slice(2); assert.ok(dawn && out);
  const output = resolve(out); await mkdir(output);
  const fixture = await buildRootControls();
  await writeFile(join(output, 'scope.json'), JSON.stringify({ scope: fixture.scope }));
  const report = await runNumericGpuFixture(resolve(dawn), output, fixture);
  console.log(JSON.stringify(report));
}
