// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS, refreshCurrentSpecularCapture, currentRegionalDisableControl } from '../tools/current-specular-capture.mjs';

const { manifest, ray, window } = await loadRayTransport('specular');
const graph = manifest.buildSpecularTransportWGSL(ray, CURRENT_SPECULAR_PARAMS), selector = window.EngineWgslModuleSelector;
const path = fileURLToPath(new URL('../.air-agents/relief-regional-expand-20261107.airspc', import.meta.url));
const bytes = existsSync(path) ? readFileSync(path) : null;
const parse = b => JSON.parse(b.subarray(16, 16 + b.readUInt32LE(8)));
const publicHelper = new URL('../.air-agents/regional-parent-release-check-20261107/tests/helpers/ray-transport.mjs', import.meta.url);

test('entry-v0 historical: current modules equal the separately exported published d97584d12 tree',
  { skip: !existsSync(publicHelper) }, async () => {
    const host = await (await import(publicHelper.href)).loadRayTransport('specular');
    const publicGraph = host.manifest.buildSpecularTransportWGSL(host.ray, CURRENT_SPECULAR_PARAMS);
    for (const name of Object.keys(graph.files)) assert.equal(graph.files[name], publicGraph.files[name]);
    assert.equal(JSON.stringify(graph.manifest), JSON.stringify(publicGraph.manifest));
  });

test('entry-v0 historical: refresh reproduces all five live generator modules with exact historic payload/metadata', { skip: !bytes }, () => {
  const next = refreshCurrentSpecularCapture(bytes, graph, selector), before = parse(bytes), after = parse(next);
  assert.deepEqual(next.subarray(16 + next.readUInt32LE(8)), bytes.subarray(16 + bytes.readUInt32LE(8)));
  const codes = Object.values(graph.files);
  for (const [i, stage] of after.manifest.stages.entries()) {
    assert.equal(stage.code, codes[i]); stage.code = before.manifest.stages[i].code;
  }
  assert.deepEqual(after, before);
  assert.throws(() => refreshCurrentSpecularCapture(next, graph, selector));
});

test('entry-v0 historical: changed graph/math/feature scope cannot enter the fixed current-source baseline', { skip: !bytes }, () => {
  for (const patch of [{ regionalParentElision: false }, { solarParentDirectionalBounds: false }]) {
    assert.throws(() => refreshCurrentSpecularCapture(bytes,
      manifest.buildSpecularTransportWGSL(ray, { ...CURRENT_SPECULAR_PARAMS, ...patch }), selector));
  }
  const bad = structuredClone(graph); bad.files['specular-solar-lighting.wgsl'] += '\n';
  assert.throws(() => refreshCurrentSpecularCapture(bytes, bad, selector));
  const extra = structuredClone(graph); extra.files['extra.wgsl'] = 'fn ignored() {}';
  assert.throws(() => refreshCurrentSpecularCapture(bytes, extra, selector));
  const reordered = structuredClone(graph); reordered.manifest.stages.reverse();
  assert.throws(() => refreshCurrentSpecularCapture(bytes, reordered, selector));
});

test('entry-v0 historical: current disable control equals actual opt-out generator with the same current Solar', { skip: !bytes }, () => {
  const current = refreshCurrentSpecularCapture(bytes, graph, selector);
  const control = currentRegionalDisableControl(current, selector), before = parse(current), after = parse(control);
  const disabled = manifest.buildSpecularTransportWGSL(ray, { ...CURRENT_SPECULAR_PARAMS, regionalParentElision: false });
  assert.deepEqual(control.subarray(16 + control.readUInt32LE(8)), current.subarray(16 + current.readUInt32LE(8)));
  for (const [i, stage] of after.manifest.stages.entries()) {
    assert.equal(stage.code, Object.values(disabled.files)[i]);
    if (i === 1) stage.code = before.manifest.stages[i].code;
  }
  assert.deepEqual(after, before); assert.throws(() => currentRegionalDisableControl(control, selector));
});

const validator = 'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe';
test('entry-v0 historical: Naga validates all five current-source baseline modules', { skip: !existsSync(validator) }, () => {
  for (const code of Object.values(graph.files)) {
    const run = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(run.error); assert.equal(run.status, 0, run.stdout + run.stderr);
  }
});
