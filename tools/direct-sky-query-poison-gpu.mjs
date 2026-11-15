import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as policy from '../shaders/webgpu/direct-sky-query-initialization.mjs';
import { runTerrainStorageProbe } from './helpers/terrain-storage-probe-gpu.mjs';
import { runOwnedProcess } from './helpers/owned-process-deadline.mjs';

// Executes only the actual consumer predicate/origin load, not terrain tracing.
export function poisonFixture() {
  const branch = text => {
    assert.equal(typeof text, 'string');
    const start = text.indexOf('    if ('), end = text.indexOf('    direction =');
    assert.ok(start >= 0 && end > start);
    return text.slice(start, end);
  };
  const original = branch(policy.skyBodyPhaseOne);
  const candidate = branch(policy.guardedSkyBodyPhaseOne);
  const rows = [];
  for (const mask of [0, 1, 8190, 8191]) for (let lane = 0; lane < 13; lane++)
    for (const state of [0, 1, 2]) rows.push([mask, lane, state, 0x7fc01234]);
  const source = `
struct Query { state:u32, origin:vec3f, };
struct Record { skyExpected:u32, skyQueries:array<Query,13>, };
var<private> directStageRecords:array<Record,1>;
var<private> qaRead:u32;
var<private> qaBits:u32;
@group(0) @binding(0) var<uniform> qaUniforms:vec4f;
@group(0) @binding(18) var<storage,read> qaField:array<f32>;
@group(1) @binding(30) var<storage,read> qaInput:array<vec4u>;
@group(1) @binding(31) var<storage,read_write> qaOutput:array<vec4u>;
fn qaOriginal(lane:u32,recordIndex:u32){
 var origin=vec3f(0.0);
${original}
 qaRead=1u;qaBits=bitcast<u32>(origin.x);
}
fn qaCandidate(lane:u32,recordIndex:u32){
 var origin=vec3f(0.0);
${candidate}
 qaRead=1u;qaBits=bitcast<u32>(origin.x);
}
@compute @workgroup_size(8) fn qaPoison(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=${rows.length}u || qaUniforms.x<0.0 || qaField[0]<0.0){return;}
 let input=qaInput[gid.x];let lane=input.y;
 directStageRecords[0].skyExpected=input.x;
 for(var i=0u;i<13u;i++){
  directStageRecords[0].skyQueries[i]=Query(input.z,vec3f(bitcast<f32>(input.w)));
 }
 if((input.x & (1u<<lane))!=0u){
  directStageRecords[0].skyQueries[lane].origin=vec3f(f32(lane+1u),0.0,0.0);
 }
 qaRead=0u;qaBits=0u;qaOriginal(lane,0u);
 let before=vec2u(qaRead,qaBits);
 qaRead=0u;qaBits=0u;qaCandidate(lane,0u);
 qaOutput[gid.x]=vec4u(before.x,qaRead,before.y,qaBits);
}`;
  return { source, rows, input: Uint32Array.from(rows.flat()), uniforms: new Float32Array(4), field: new Float32Array(4) };
}

export function checkPoisonOutput(fixture, bytes) {
  assert.equal(bytes.length, (fixture.rows.length + 3) * 16);
  let staleReadsPrevented = 0, countedReads = 0;
  fixture.rows.forEach(([mask, lane, state], index) => {
    const read = at => bytes.readUInt32LE(index * 16 + at * 4);
    const expected = state === 1 && (mask & (1 << lane)) !== 0;
    assert.equal(read(0), Number(state === 1));
    assert.equal(read(1), Number(expected));
    if (expected) { assert.equal(read(2), read(3)); countedReads++; }
    else { assert.equal(read(3), 0); if (state === 1) staleReadsPrevented++; }
  });
  for (let at = fixture.rows.length * 16; at < bytes.length; at += 4) assert.equal(bytes.readUInt32LE(at), 0xdeadbeef);
  return { cases: fixture.rows.length, staleReadsPrevented, countedReads,
    scope: 'Actual consumer branch only; no producer, body root, image, full graph or performance qualification.' };
}

async function run(dawn, out) {
  await mkdir(out); const f = poisonFixture();
  await writeFile(join(out, 'source.wgsl'), f.source, { flag: 'wx' });
  await writeFile(join(out, 'input.bin'), f.input, { flag: 'wx' });
  const result = await runTerrainStorageProbe(dawn, { ...f, entryPoint: 'qaPoison',
    outputBytes: (f.rows.length + 3) * 16, workgroups: Math.ceil(f.rows.length / 8) });
  await writeFile(join(out, 'output.bin'), result.bytes, { flag: 'wx' });
  await writeFile(join(out, 'report.json'), JSON.stringify({ ...checkPoisonOutput(f, result.bytes),
    diagnostics: result.diagnostics, errors: result.errors }, null, 2), { flag: 'wx' });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [dawn, destination, child] = process.argv.slice(2); assert.ok(dawn && destination);
  const out = resolve(destination);
  if (child === 'child') await run(resolve(dawn), out);
  else {
    await mkdir(out); const logs = { stdout: [], stderr: [] };
    const owner = await runOwnedProcess(process.execPath,
      [fileURLToPath(import.meta.url), resolve(dawn), join(out, 'probe'), 'child'],
      { deadlineMs: 90000, onOutput: (name, bytes) => logs[name].push(bytes) });
    for (const [name, parts] of Object.entries(logs)) await writeFile(join(out, name + '.log'), Buffer.concat(parts));
    await writeFile(join(out, 'owner.json'), JSON.stringify(owner, null, 2));
    console.log(JSON.stringify(owner)); if (!owner.passed) process.exitCode = 1;
  }
}
