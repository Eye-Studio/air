import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, openSync, readSync, closeSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { reliefWorkgroupHeaderSource, reliefWorkgroupHeaderCapture,
  HEADER_SHARED_DECLARATION, HEADER_PREFLIGHT, ORIGINAL_ENTRY, SHARED_ENTRY,
  ORIGINAL_ENABLED, SHARED_ENABLED } from '../tools/relief-workgroup-header-capture.mjs';

const { window } = await loadRayTransport('specular');
const selector = window.EngineWgslModuleSelector, range = selector.functionRange;
const path = fileURLToPath(new URL('../.air-agents/relief-regional-expand-20261107.airspc', import.meta.url));
let metadata;
if (existsSync(path)) {
  const fd = openSync(path, 'r');
  try {
    const h = Buffer.alloc(16);
    assert.equal(readSync(fd, h, 0, 16, 0), 16);
    assert.equal(h.subarray(0, 8).toString(), 'AIRSPC01');
    assert.ok(h.readUInt32LE(8) <= 16 * 1024 * 1024);
    const json = Buffer.alloc(h.readUInt32LE(8));
    assert.equal(readSync(fd, json, 0, json.length, 16), json.length);
    metadata = JSON.parse(json);
  } finally { closeSync(fd); }
}
const solar = metadata?.manifest.stages[3].code, captured = { skip: !metadata };
const fn = (source, name) => range(source, name).text;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('exact captured source reverses fully; every nonentry/nonwrapper function is byte-identical', captured, () => {
  assert.equal(sha(solar), 'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad');
  const result = reliefWorkgroupHeaderSource(solar, range);
  assert.ok(result.endsWith(HEADER_SHARED_DECLARATION));
  const restored = result.slice(0, -HEADER_SHARED_DECLARATION.length)
    .replace(SHARED_ENTRY + HEADER_PREFLIGHT, ORIGINAL_ENTRY).replace(SHARED_ENABLED, ORIGINAL_ENABLED);
  assert.equal(restored, solar);
  for (const match of selector.maskStageComments(solar).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (!['specularMain', 'globalReliefEnabled'].includes(match[1])) {
      assert.equal(fn(result, match[1]), fn(solar, match[1]), match[1]);
    }
  }
  assert.equal(fn(result, 'globalReliefEnabled'), SHARED_ENABLED);
  assert.equal((result.match(/@compute\b/g) || []).length, 1);
  assert.deepEqual(result.match(/@group\([^\n]+/g), solar.match(/@group\([^\n]+/g));
});

test('one writer calls the literal header; all original returns and helper calls follow the barrier', captured, () => {
  const result = reliefWorkgroupHeaderSource(solar, range), entry = fn(result, 'specularMain');
  assert.ok(entry.startsWith(SHARED_ENTRY + HEADER_PREFLIGHT));
  assert.match(result, /@compute @workgroup_size\(8, 8\)\nfn specularMain/);
  assert.match(HEADER_PREFLIGHT, /if \(qaLocalIndex == 0u\)/);
  assert.match(HEADER_PREFLIGHT, /qaReliefHeaderValid = globalReliefHeaderOk\(\);/);
  assert.doesNotMatch(HEADER_PREFLIGHT, /globalReliefEnabled\(|\breturn\b/);
  const barrier = entry.indexOf('workgroupBarrier();');
  assert.ok(barrier >= 0 && barrier < entry.indexOf('let pixel = glassTilePixel(gid);'));
  assert.equal(entry.split('workgroupBarrier();').length, 2);
  const returns = [...entry.matchAll(/\breturn\s*;/g)];
  assert.ok(returns.length > 0);
  assert.ok(returns.every(match => match.index > barrier));
  assert.equal(fn(result, 'globalReliefHeaderOk'), fn(solar, 'globalReliefHeaderOk'));
  const callers = [];
  for (const match of selector.maskStageComments(result).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    const text = fn(result, match[1]), body = selector.maskStageComments(text.slice(text.indexOf('{') + 1));
    if (/\bglobalReliefEnabled\s*\(/.test(body)) callers.push(match[1]);
  }
  assert.deepEqual(callers.sort(), ['intersectGlobalReliefDistance', 'intersectGravityBodyDistanceHit']);
  assert.match(result, /@group\(0\) @binding\(18\) var<storage, read> globalRelief/);
});

test('source/capture drift and malformed selectors fail closed before untrusted extraction', () => {
  const noRange = () => assert.fail('SHA admission must precede extraction');
  for (const input of [null, '', 'fn fake() {}', solar && solar + '\n',
    solar && solar.replace('@workgroup_size(8, 8)', '@workgroup_size(16, 8)'),
    solar && solar + HEADER_SHARED_DECLARATION]) {
    assert.throws(() => reliefWorkgroupHeaderSource(input, noRange), /Exact immutable/);
  }
  for (const bytes of [null, Buffer.alloc(16), new Uint8Array(16), Buffer.from(new SharedArrayBuffer(16))]) {
    assert.throws(() => reliefWorkgroupHeaderCapture(bytes, noRange), /Exact qualified/);
  }
  if (solar) {
    assert.throws(() => reliefWorkgroupHeaderSource(solar,
      () => ({ start: 0, end: 1, text: ORIGINAL_ENABLED })), /Exact enabled/);
    assert.throws(() => reliefWorkgroupHeaderSource(reliefWorkgroupHeaderSource(solar, range), noRange), /Exact immutable/);
  }
});

// Execute the exported scalar preflight and enabled bodies in two CPU phases.
// This models barrier participation, not WGSL scheduling or GPU memory visibility.
function groupModel(valid, width, height, eligible, { omit = false, guardBeforeBarrier = false } = {}) {
  const state = { valid: false }, arrivals = new Set(), observations = [];
  let validations = 0;
  const preflight = new Function('qaLocalIndex', 'globalReliefHeaderOk', 'workgroupBarrier', 'state',
    HEADER_PREFLIGHT.replace(/\b(\d+)u\b/g, '$1').replaceAll('qaReliefHeaderValid', 'state.valid'));
  const enabled = new Function('state', SHARED_ENABLED.slice(SHARED_ENABLED.indexOf('{') + 1, -1)
    .replaceAll('qaReliefHeaderValid', 'state.valid'));
  const active = index => index % 8 < width && Math.floor(index / 8) < height && eligible(index);
  for (let lane = 63; lane >= 0; lane--) {
    if (guardBeforeBarrier && !active(lane)) continue;
    if (!omit) preflight(lane, () => { validations++; return valid; }, () => arrivals.add(lane), state);
  }
  if (!omit) assert.equal(arrivals.size, 64, 'all lanes, including inactive/tails, must synchronize');
  for (let lane = 0; lane < 64; lane++) if (active(lane)) observations.push([lane, enabled(state)]);
  return { validations, arrivals: arrivals.size, observations };
}

test('scoped 64-lane CPU model covers partial/inactive groups, repeated dispatches and omission negatives', () => {
  for (const valid of [true, false, true]) {
    for (const [width, height, eligible] of [[8, 8, () => true], [3, 5, i => i !== 0],
      [1, 1, () => true], [8, 8, () => false], [0, 0, () => false]]) {
      // Independent group state per workgroup and dispatch, never temporal reuse.
      for (let group = 0; group < 3; group++) {
        const result = groupModel(valid, width, height, eligible);
        assert.equal(result.validations, 1);
        assert.equal(result.arrivals, 64);
        assert.ok(result.observations.every(([, value]) => value === valid));
        assert.equal(result.observations.length,
          Array.from({ length: 64 }, (_, i) => i).filter(i => i % 8 < width && Math.floor(i / 8) < height && eligible(i)).length);
      }
    }
  }
  const normal = groupModel(true, 3, 5, i => i !== 0);
  const omitted = groupModel(true, 3, 5, i => i !== 0, { omit: true });
  assert.notDeepEqual(omitted.observations, normal.observations);
  assert.ok(omitted.observations.every(([, value]) => value === false));
  assert.throws(() => groupModel(true, 3, 5, i => i !== 0, { guardBeforeBarrier: true }), /all lanes/);
});

test('one full capture transform preserves payload, resources, schedule and other four stages', captured, () => {
  const bytes = readFileSync(path), before = sha(bytes), size = bytes.readUInt32LE(8);
  assert.equal(before, '9a623739d29811164eef11f66247ac9fedff2314606fd676170162bb5eecc5b4');
  const result = reliefWorkgroupHeaderCapture(bytes, range), nextSize = result.readUInt32LE(8);
  assert.equal(sha(bytes), before);
  assert.equal(result.readUInt32LE(12), bytes.readUInt32LE(12));
  assert.equal(sha(result.subarray(16 + nextSize)), sha(bytes.subarray(16 + size)));
  const next = JSON.parse(result.subarray(16, 16 + nextSize));
  assert.equal(next.manifest.stages[3].code, reliefWorkgroupHeaderSource(solar, range));
  next.manifest.stages[3].code = solar;
  assert.deepEqual(next, metadata);
  assert.equal(metadata.inputs.filter(r => r.id === 'group0:18').length, 1);
  assert.equal(metadata.output.filter(r => r.id === 'group0:18').length, 0);
  for (const stage of metadata.manifest.stages) {
    assert.equal(stage.bindGroups[0].entries.find(e => e.binding === 18).buffer.type, 'read-only-storage');
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe'].find(p => existsSync(p));
test('actual Naga validates workgroup memory and uniform barrier reach in captured Solar',
  { skip: !solar || !validator || !existsSync(validator) }, () => {
    const run = spawnSync(validator, [], { input: reliefWorkgroupHeaderSource(solar, range),
      encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(run.error); assert.equal(run.status, 0, run.stdout + run.stderr);
  });
