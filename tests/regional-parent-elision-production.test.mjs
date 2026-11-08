// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, openSync, readSync, closeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_SINGLE_CALL,
  elideRegionalCoarseParent } from '../shaders/webgpu/regional-parent-elision.mjs';

const loaded = await loadRayTransport('specular');
const { manifest, ray, builder } = loaded;
const range = builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  globalRelief: true, reliefSourceCapability: 'single-point-v3',
  reliefDirectionalBounds: true, solarParentDirectionalBounds: true,
  lineLighting: false, cloudTransport: false, pointSampleFusion: true };
const file = 'specular-expand.wgsl';
const build = overrides => manifest.buildSpecularTransportWGSL(ray, { ...params, ...overrides });
const disabled = build({ regionalParentElision: false });
const enabled = build({});
const sha = value => createHash('sha256').update(value).digest('hex');

test('entry-v0 historical: shared function text matches the independently pinned measured single-call shape', () => {
  assert.equal(loaded.window.EnginePointSampleFusion.elideRegionalCoarseParent, elideRegionalCoarseParent);
  assert.equal(sha(REGIONAL_HEIGHT_ORIGINAL), 'a70d299798658e5578ee826a16419e66366345852009ca3c187cb4544cb4df4a');
  assert.equal(sha(REGIONAL_HEIGHT_SINGLE_CALL), '3b90e829b3dbbe9b187a43a5b1a4ead46e6fd05071aee2a529763bf8fdd99fbf');
  assert.equal(REGIONAL_HEIGHT_SINGLE_CALL.split('globalReliefCoarseHeight(lat, lon)').length, 2);
  assert.equal(range(disabled.files[file], 'globalReliefPrimaryHeight').text, REGIONAL_HEIGHT_ORIGINAL);
  assert.equal(range(enabled.files[file], 'globalReliefPrimaryHeight').text, REGIONAL_HEIGHT_SINGLE_CALL);
});

test('entry-v0 historical: default, explicit true and undefined enable only final SpecularExpand; false is exact baseline', () => {
  assert.deepEqual(build({ regionalParentElision: true }), enabled);
  assert.deepEqual(build({ regionalParentElision: undefined }), enabled);
  assert.deepEqual(build({ regionalParentElision: false }), disabled);
  assert.notEqual(enabled.files[file], disabled.files[file], 'reject a vacuous/no-op route');
  assert.equal(disabled.files[file].split(REGIONAL_HEIGHT_ORIGINAL).length, 2);
  assert.equal(enabled.files[file], disabled.files[file].replace(REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_SINGLE_CALL));
  assert.equal(enabled.files[file], elideRegionalCoarseParent(disabled.files[file], range));
  assert.equal(Object.keys(enabled.files).length, 5);
  for (const [name, source] of Object.entries(disabled.files)) {
    if (name !== file) assert.equal(enabled.files[name], source, name);
  }
  assert.deepEqual({ ...enabled, files: undefined }, { ...disabled, files: undefined }, 'all graph metadata/layouts unchanged');
});

test('entry-v0 historical: directional and point-parent settings do not widen or suppress the qualified regional route', () => {
  for (const options of [
    { reliefDirectionalBounds: false, solarParentDirectionalBounds: false },
    { pointParentElision: false },
  ]) {
    const before = build({ ...options, regionalParentElision: false });
    const after = build({ ...options, regionalParentElision: true });
    assert.notEqual(after.files[file], before.files[file]);
    assert.equal(after.files[file], before.files[file].replace(REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_SINGLE_CALL));
    assert.deepEqual({ ...after, files: undefined }, { ...before, files: undefined });
    for (const name of Object.keys(before.files).filter(name => name !== file)) {
      assert.equal(after.files[name], before.files[name], name);
    }
  }
});

test('entry-v0 historical: unfused and unsupported capability graphs remain byte-identical regardless of requested enable', () => {
  for (const options of [
    { pointSampleFusion: false },
    { pointSampleFusion: false, reliefSourceCapability: 'full' },
    { pointSampleFusion: false, reliefSourceCapability: 'overview-v1' },
    { pointSampleFusion: false, reliefSourceCapability: 'point-pair-v3-v4' },
    { pointSampleFusion: false, primaryWater: true, solarParentDirectionalBounds: false },
    { pointSampleFusion: false, cloudTransport: true, solarParentDirectionalBounds: false },
    { pointSampleFusion: false, worldGeometry: false, globalRelief: false,
      reliefSourceCapability: 'full', reliefDirectionalBounds: false, solarParentDirectionalBounds: false },
  ]) {
    const baseline = build({ ...options, regionalParentElision: false });
    assert.deepEqual(build({ ...options, regionalParentElision: true }), baseline, JSON.stringify(options));
    assert.deepEqual(build({ ...options, regionalParentElision: undefined }), baseline);
  }
});

test('entry-v0 historical: Direct, Glass and Glossy roles never acquire the Expand-only rewrite', async () => {
  for (const kind of ['direct', 'glass', 'glossy']) {
    const host = await loadRayTransport(kind);
    const method = 'build' + kind[0].toUpperCase() + kind.slice(1) + 'TransportWGSL';
    const graph = extra => host.manifest[method](host.ray, { ...params, ...extra });
    const baseline = graph({ regionalParentElision: false });
    assert.deepEqual(graph({ regionalParentElision: true }), baseline, kind);
    assert.deepEqual(graph({}), baseline, kind);
  }
});

test('entry-v0 historical: defined nonboolean options fail closed, including otherwise unsupported graphs', () => {
  for (const value of [null, 0, 1, 'true', 'false', [], {}, () => true]) {
    assert.throws(() => build({ regionalParentElision: value }), /regional|boolean/i);
    assert.throws(() => build({ pointSampleFusion: false, regionalParentElision: value }), /regional|boolean/i);
  }
});

test('entry-v0 historical: shared helper rejects function/selector drift and leaves caller source unchanged', () => {
  const source = disabled.files[file], copy = source.slice();
  const output = elideRegionalCoarseParent(source, range);
  assert.equal(source, copy);
  assert.equal(output.replace(REGIONAL_HEIGHT_SINGLE_CALL, REGIONAL_HEIGHT_ORIGINAL), source);
  for (const bad of [source.replace('coordinate * 60.0', 'coordinate * 30.0'), output,
    source + '\n' + REGIONAL_HEIGHT_ORIGINAL]) {
    assert.throws(() => elideRegionalCoarseParent(bad, range));
  }
  assert.throws(() => elideRegionalCoarseParent(source,
    () => ({ start: 0, end: 1, text: REGIONAL_HEIGHT_ORIGINAL })));
});

function readCaptureMetadata(path) {
  const fd = openSync(path, 'r');
  try {
    const header = Buffer.alloc(16);
    assert.equal(readSync(fd, header, 0, 16, 0), 16);
    assert.equal(header.subarray(0, 8).toString(), 'AIRSPC01');
    const size = header.readUInt32LE(8);
    assert.ok(size > 0 && size <= 16 * 1024 * 1024);
    const json = Buffer.alloc(size);
    assert.equal(readSync(fd, json, 0, size, 16), size);
    return JSON.parse(json);
  } finally { closeSync(fd); }
}
const originalCapture = fileURLToPath(new URL('../.air-agents/relief-wrap-217-20261106.airspc', import.meta.url));
const measuredCapture = fileURLToPath(new URL('../.air-agents/relief-regional-expand-20261107.airspc', import.meta.url));
test('entry-v0 historical: retained measured Expand matches generated output after only exact wrap-function restoration',
  { skip: !existsSync(originalCapture) || !existsSync(measuredCapture) }, () => {
    // Read metadata only, not either 400+ MiB payload. These pins attest source, not GPU execution.
    const original = readCaptureMetadata(originalCapture).manifest.stages.find(s => s.id === 'specularExpand').code;
    const measured = readCaptureMetadata(measuredCapture).manifest.stages.find(s => s.id === 'specularExpand').code;
    assert.equal(sha(original), '7e75943e8f7f1015dac3e8dcf34cf01cc97863774b86afec3aa8129970b4d09b');
    assert.equal(sha(measured), 'ba5fa58cef1e919ec41291fd134609d78e1bdbed8b03e4a766ff926b0b7e526e');
    const oldWrap = range(original, 'globalReliefWrapX').text;
    const tokens = code => loaded.window.EngineWgslModuleSelector.maskStageComments(code).replace(/\s+/g, '');
    const restoreWrap = source => {
      const current = range(source, 'globalReliefWrapX');
      assert.equal(tokens(current.text), tokens(oldWrap), 'only wrap comments/whitespace may differ');
      return source.slice(0, current.start) + oldWrap + source.slice(current.end);
    };
    assert.equal(restoreWrap(disabled.files[file]), original, 'no other historical drift normalized');
    assert.equal(restoreWrap(enabled.files[file]), measured);
    assert.equal(measured, original.replace(REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_SINGLE_CALL));
  });

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe']
    .find(path => existsSync(path));
test('entry-v0 historical: actual Naga accepts generated default and disable-control Expand sources',
  { skip: !validator || !existsSync(validator) }, () => {
    for (const graph of [enabled, disabled]) {
      const result = spawnSync(validator, [], { input: graph.files[file], encoding: 'utf8',
        windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stdout + result.stderr);
    }
  });
