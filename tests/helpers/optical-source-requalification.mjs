import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { assertBoxSourceRevision } from './box-source-revision.mjs';
import { hasRenderTickSourceRevision, restorePreRenderTickSource } from './render-tick-source-revision.mjs';
import {restoreCompilerDetailHost} from './rocket-render-host-revision.mjs';

const root = new URL('../../docs/evidence/optical-receiver-domain-live-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = b => createHash('sha256').update(b).digest('hex');
const normalize = b => b.toString().replaceAll('\r\n', '\n');
const reportPin = index.artifacts['report.json'];
const reportBytes = await readFile(new URL(reportPin.file, root));
assert.equal(sha(reportBytes), reportPin.sha256);
const report = JSON.parse(reportBytes);
assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
assert.equal(report.characterInputMode, 'managed');
assert.equal(report.characterInputsBefore.lastSubmittedGeneration, 74);
assert.equal(report.characterInputsAfter.bytes, 0);
assert.deepEqual(report.baselineComparison, { byteExactReadbacks: 105, sampleFrames: 74,
  baselineArchive: 'optical-live-graph-20261108', savedBytes: 96 * 64 * 48 - 13 * 32 * 3 });
const evolved = new Set(['rhi/webgpu-optical-temporal-owner.mjs', 'rhi/webgpu-optical-camera-graph.mjs',
  'engine/render/optical-live-plan.mjs', 'tools/optical-live-graph-gpu.mjs', 'rhi/webgpu-aperture-transport.mjs',
  'engine/render/optical-reactive-plan.mjs', 'rhi/webgpu-optical-reactive.mjs',
  'engine/character/previous-geometry.mjs', 'rhi/webgpu-optical-character-inputs.mjs', 'shaders/webgpu/aperture-transport-graph.mjs']);
const hullPath = 'engine/render/optical-shadow-height-hull.mjs';
const hullPin = index.sources[hullPath]; assert.ok(hullPin);
const hullSource = await readFile(new URL(hullPin.file, root));
assert.equal(hullSource.length, hullPin.bytes); assert.equal(sha(hullSource), hullPin.sha256);
assert.equal(normalize(await readFile(new URL('../../' + hullPath, import.meta.url))), normalize(hullSource));
const domainPath = 'engine/render/optical-shadow-domain.mjs';
const domainPin = index.sources[domainPath]; assert.ok(domainPin);
const domainSource = await readFile(new URL(domainPin.file, root));
assert.equal(domainSource.length, domainPin.bytes); assert.equal(sha(domainSource), domainPin.sha256);
assert.equal(normalize(await readFile(new URL('../../' + domainPath, import.meta.url))), normalize(domainSource));

/** Historical artifacts stay immutable. The exact tick revision is reversed
 * for source authentication only. Other listed optical revisions advance to
 * their separately GPU-requalified snapshot; future edits still fail closed. */
export async function assertRequalifiedOpticalSource(path, current, archived) {
  if(path==='rhi/webgpu-pro-pipelines.js')current=restoreCompilerDetailHost(normalize(current));
  if (normalize(current) === normalize(archived)) return;
  // Tick reversal authenticates historical source only; it adds no GPU claim.
  if (hasRenderTickSourceRevision(path)) {
    assert.equal(restorePreRenderTickSource(path, normalize(current)), normalize(archived), path); return;
  }
  // Only the separately tested box kernel advances; historical whole-frame
  // GPU/native claims stay on entry-v0. Everything outside that function is exact.
  if (path === 'shaders/webgpu/ray-scene.js') {
    assertBoxSourceRevision(normalize(archived), normalize(current)); return;
  }
  assert.ok(evolved.has(path), `Unqualified optical source drift: ${path}`);
  const pin = index.sources[path]; assert.ok(pin, path);
  const approved = await readFile(new URL(pin.file, root));
  assert.equal(approved.length, pin.bytes); assert.equal(sha(approved), pin.sha256);
  assert.equal(normalize(current), normalize(approved), `Source differs from GPU-requalified revision: ${path}`);
}
