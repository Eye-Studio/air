// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { buildPointShellObserverStage as build } from '../tools/point-shell-observer-stage.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const code = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
}).files['specular-solar-lighting.wgsl'];
const bindGroups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, g, b, qualifier] of code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
  bindGroups[+g].entries.push({ binding: +b, visibility: 4,
    buffer: { type: qualifier?.includes('uniform') ? 'uniform' : qualifier?.includes('read_write') ? 'storage' : 'read-only-storage' } });
}
const stage = { code, bindGroups, entryPoint: 'specularMain', extra: { values: [1] } };
const result = build(code, selector, bindGroups);

test('entry-v0 historical: canonical shell closure is byte-identical and only frame uniforms survive', () => {
  const names = [...selector.maskStageComments(result.code).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  assert.ok(names.includes('intersectGravityBodyShellRange'));
  for (const n of names.filter(n => n !== result.entryPoint)) {
    assert.equal(selector.functionRange(result.code, n).text, selector.functionRange(code, n).text);
  }
  assert.deepEqual(result.bindGroups.slice(0, 3), [{ entries: [bindGroups[0].entries.find(e => e.binding === 0)] }, { entries: [] }, { entries: [] }]);
  assert.doesNotMatch(result.code, /\bfn (?:globalReliefField|intersectGravityBody|specularMain)\s*\(/);
  assert.equal((result.code.match(/@compute\b/g) || []).length, 1);
  assert.equal(result.entryPoint, 'qaShellMain');
  // Shared assembler retains original type declarations, but no terrain functions.
  assert.ok(result.code.length < 32768, `selected shell module bounded: ${result.code.length} bytes`);
});

test('entry-v0 historical: entry ABI has full output write, exact clipping and independent dispatch bounds', () => {
  assert.match(result.code, /origin: vec3f, minT: f32, direction: vec3f, maxT: f32/);
  assert.match(result.code, /var<uniform> qaShellHeader: vec4f;/);
  assert.match(result.code, /gid.y != 0u \|\| gid.z != 0u/);
  assert.match(result.code, /min\(arrayLength\(&qaShellQueries\), arrayLength\(&qaShellResults\)\)/);
  assert.match(result.code, /let radius = uGravityBodyRadius\(\) \+ qaShellHeader.x;/);
  assert.match(result.code, /vec4f\(shell.x, shell.y, max\(max\(query.minT, shell.x\), 0.0\), min\(query.maxT, shell.y\)\)/);
  assert.deepEqual(result.bindGroups[3].entries.map(e => [e.binding, e.buffer.type, e.buffer.minBindingSize]),
    [[0, 'read-only-storage', 32], [1, 'storage', 16], [2, 'uniform', 16]]);
  assert.deepEqual([result.manifest.originOffset, result.manifest.minTOffset, result.manifest.directionOffset, result.manifest.maxTOffset], [0, 12, 16, 28]);
  for (const key of ['canRejectRay', 'portableWgslCertificate', 'qualityAccepted', 'performanceAccepted']) assert.equal(result.manifest[key], false);
});

test('entry-v0 historical: source/layout/collision drift fail closed and caller metadata remains owned', () => {
  const before = structuredClone(stage), fresh = build(code, selector, bindGroups);
  fresh.bindGroups[0].entries[0].buffer.type = 'storage';
  assert.deepEqual(stage, before);
  assert.throws(() => build(code.replace('let a = dot(rd, rd);', 'let a = 1.0;'), selector, bindGroups), /source drift/);
  for (const name of ['QaShellQuery', 'qaShellHeader', 'qaShellResults', 'qaShellQueries', 'qaShellMain']) {
    assert.throws(() => build(code + `\nconst ${name} = 0u;`, selector, bindGroups), /collision/);
  }
  for (const edit of [s => s.bindGroups[0].entries.push(structuredClone(s.bindGroups[0].entries[0])),
    s => { s.bindGroups[0].entries[0].buffer.type = 'storage'; }, s => s.bindGroups.push({ entries: [] })]) {
    const changed = structuredClone(stage); edit(changed); assert.throws(() => build(changed.code, selector, changed.bindGroups));
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe'].find(existsSync);
test('entry-v0 historical: existing Naga validates shell-only observer', { skip: !validator || !existsSync(validator) }, () => {
  const run = spawnSync(validator, [], { input: result.code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(run.error); assert.equal(run.status, 0, run.stdout + run.stderr);
});
