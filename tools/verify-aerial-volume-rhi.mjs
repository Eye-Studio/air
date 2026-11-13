import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { verifyAerialRgbStates } from './verify-aerial-rgb-rhi.mjs';
import { loadRocketEvidence } from '../tests/helpers/rocket-evidence-cas.mjs';

export const AERIAL_VOLUME_CONFIG = Object.freeze({ tilePixels: 16, depthSegments: 32,
  farDistance: 1e6, depthScale: 1 });
// Executed source bytes, not a promise that a different checkout is equivalent.
export const AERIAL_VOLUME_SOURCES = Object.freeze({
  'engine/render/aerial-volume-layout.mjs': 'a119066dad91a87299fb6f8ed7c582404f9be21eca2fbce38674dccb78f8ce61',
  'shaders/webgpu/aerial-volume.mjs': '5db43ff80c59f96f1300aa239404ab0bd2c2b02981c230d31e328c5a639f112f',
  'rhi/webgpu-aerial-volume.mjs': '9ad78dc67a0c683ddcae879f856b4cff7cb3220e5cc9297a78ee62260fd3832b',
  'tools/helpers/aerial-volume-rhi-qa.mjs': 'd505e2513a96bc02350d26c8ca059264eeb1df27789d3750a47911fc87961b15',
});
export const AERIAL_DEMAND_SOURCES = Object.freeze({ ...AERIAL_VOLUME_SOURCES,
  'shaders/webgpu/aerial-volume-demand.mjs': 'c9fd33491843c8d992783dddd345b68cd1f572cbe085e998430902c3801fe368',
  'rhi/webgpu-aerial-volume-demand.mjs': 'ccbebb79c27f9d724240c2cdad73ec877362e32e50bf867c1917ac940331bf2a',
  'tools/helpers/aerial-volume-demand-rhi-qa.mjs': '2a08fe4306e8f62d17154c7dac2f237ed3db54639a6a62347720638a093bb9e1',
});

export function verifyAerialVolumeRuntime({ input, runtime, final, phase = 'hdr', transport = 'volume' }) {
  assert.ok(['hdr', 'cost'].includes(phase));
  assert.ok(['volume', 'demand'].includes(transport));
  const demand = transport === 'demand';
  assert.equal(input.aerialVolumeDemand, demand ? true : undefined);
  assert.equal(input.aerialVolume, true);
  if (phase === 'hdr') {
    assert.equal(input.aerialRgbHDRComparison, true); assert.equal(input.aerialRgbCost, undefined);
  } else {
    assert.equal(input.aerialRgbCost, true); assert.equal(input.aerialPostCostHDR, true);
    assert.equal(input.aerialRgbHDRComparison, undefined);
    assert.equal(input.aerialVolumeQualifiedHdrSha256, 'a9e4aa0062b1171c69abdd6f8c6795b6da289840774f245f5b06c63c77af1991');
  }
  assert.equal(input.diagnosticOnly, true); assert.deepEqual(input.volumeConfig, AERIAL_VOLUME_CONFIG);
  assert.equal(input.aerialEligibility, undefined);
  assert.deepEqual(final.errors, []); assert.deepEqual(final.diagnostics, []);
  assert.equal(runtime.qaOnly, true); assert.equal(runtime.defaultActivated, false);
  assert.equal(runtime.installCount, 1); assert.deepEqual(runtime.config, AERIAL_VOLUME_CONFIG);
  for (const key of ['buildCount', 'ownerCount', 'layoutAdaptationCount', 'encodeCount', 'producerCount', 'resolveCount'])
    assert.ok(Number.isSafeInteger(runtime[key]) && runtime[key] > 0, key);
  assert.ok(runtime.layoutAdaptationCount >= 2); assert.ok(runtime.encodeCount >= 12);
  assert.equal(runtime.producerCount, runtime.encodeCount); assert.equal(runtime.resolveCount, runtime.encodeCount);
  if (demand) {
    assert.equal(runtime.demandCulling, true); assert.equal(runtime.demandCount, runtime.encodeCount);
    assert.ok(Number.isSafeInteger(runtime.demandPipelineCount) && runtime.demandPipelineCount > 0);
  }
  const compared = final.samples.filter(sample => Object.hasOwn(sample.gpuPassMs ?? {}, 'aerial-comparison-canonical'));
  assert.ok(compared.length >= 12, 'Twelve timestamped real comparison frames required');
  for (const sample of compared) {
    assert.equal(sample.gpuPassTruncated, false);
    for (const name of ['aerial-comparison-canonical', 'aerial-volume-produce', 'aerial-volume-resolve'])
      assert.ok(Number.isFinite(sample.gpuPassMs[name]) && sample.gpuPassMs[name] >= 0, name);
    assert.equal(Object.hasOwn(sample.gpuPassMs, 'aerial-volume-demand'), demand);
    if (demand) assert.ok(Number.isFinite(sample.gpuPassMs['aerial-volume-demand']) && sample.gpuPassMs['aerial-volume-demand'] >= 0);
    for (const name of ['aerial-field-produce', 'aerial-field-resolve'])
      assert.equal(Object.hasOwn(sample.gpuPassMs, name), false, 'Legacy field must not masquerade as volume');
  }
  return { comparisonFrames: compared.length, successfulEncodes: runtime.encodeCount };
}

export async function verifyAerialVolumeRhi(read, { phase = 'hdr', transport = 'volume' } = {}) {
  const json = async name => JSON.parse((await read(name)).toString('utf8'));
  const owner = await json('owner.json');
  assert.equal(owner.deadlineExpired, false); assert.equal(owner.killError, null);
  assert.ok([0, 1].includes(owner.code), 'Owned process must be terminal, not timed out');
  const input = await json('probe/input-settings.json'), final = await json('probe/final-progress.json');
  const runtime = verifyAerialVolumeRuntime({ input,
    runtime: await json('probe/aerial-volume-runtime.json'), final, phase, transport });
  const prepared = await json('probe/prepared-status.json');
  assert.equal(prepared.core.state, 'ready'); assert.equal(prepared.reflection.base, 'ready');
  assert.equal(prepared.reliefSource.current, 'point-pair-v3-v4');
  const reference = loadRocketEvidence(new URL('../docs/evidence/aerial-rgb-full-rhi-20261112/', import.meta.url), []);
  assert.equal(reference.manifest.sha256, '42e96b9b7ebd923b0627b9dd8da88488234f1a002372564fd048a3cbdc9065f1');
  const files = reference.archive.cases.rhi.files;
  const referenceJson = name => JSON.parse(reference.blob(files['probe/' + name]).toString('utf8'));
  assert.deepEqual(input.frame, referenceJson('input-settings.json').frame);
  const provenance = await json('probe/source-provenance.json');
  assert.deepEqual(provenance.qaHooks, { beforeRendererLoad: true });
  const paths = provenance.files.map(row => row.relativePath);
  assert.equal(new Set(paths).size, paths.length);
  assert.deepEqual([...paths].sort(), referenceJson('source-provenance.json').files.map(row => row.relativePath).sort());
  for (const row of provenance.files) {
    const ref = files['runtime-source/' + row.relativePath];
    let expected = ref?.sha256;
    if (row.relativePath === 'engine/render/aerial-field-policy.mjs') {
      const source = reference.blob(ref).toString('utf8');
      assert.equal(source.split('bodyCoverage >= 0.5;').length, 2);
      expected = createHash('sha256').update(source.replace('bodyCoverage >= 0.5;', 'bodyCoverage >= 0.25;')).digest('hex');
    }
    assert.equal(row.sha256, expected, row.relativePath);
  }
  const assets = rows => rows.map(row => JSON.stringify(row)).sort();
  assert.deepEqual(assets(final.assets), assets(referenceJson('final-progress.json').assets));
  const packet = await read('probe/global-relief.bin');
  assert.equal(createHash('sha256').update(packet).digest('hex'), files['probe/global-relief.bin'].sha256);
  const sources = await json('probe/aerial-volume-sources.json');
  const sourcePins = transport === 'demand' ? AERIAL_DEMAND_SOURCES : AERIAL_VOLUME_SOURCES;
  assert.deepEqual(sources.sources.map(x => x.path).sort(), Object.keys(sourcePins).sort());
  for (const source of sources.sources) {
    const bytes = await read('probe/volume-source-' + source.path.replaceAll('/', '_'));
    assert.equal(bytes.length, source.bytes);
    assert.equal(source.sha256, sourcePins[source.path]);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), source.sha256);
  }
  const hdrReport = await json('probe/aerial-rgb-hdr.json');
  let serial = -1;
  for (const state of hdrReport.states) {
    assert.ok(state.metadata.serial > serial); serial = state.metadata.serial;
    assert.equal(state.metadata.generation, 1); assert.equal(state.metadata.viewSlot, 0);
    assert.equal(state.metadata.source, 'point-pair-v3-v4');
    assert.equal(state.metadata.view.atmosphereEnabled, true);
    assert.equal(state.metadata.view.cloudsEnabled, false); assert.equal(state.metadata.view.waterEnabled, false);
  }
  const hdr = await verifyAerialRgbStates(hdrReport, name => read('probe/' + name));
  const accepted = hdr.hdrAccepted && owner.code === 0 && owner.passed === true;
  return { evidenceValid: true, accepted, runtime, hdr,
    scope: 'Same-frame pre-late-rigid HDR only; not final display, ordinary runtime, performance or default admission' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const directory = resolve(process.argv[2]);
  const result = await verifyAerialVolumeRhi(name => readFile(join(directory, name)),
    { transport: process.argv[3] === '--demand' ? 'demand' : 'volume' });
  console.log(JSON.stringify(result, null, 2));
  if (!result.accepted) process.exitCode = 1;
}
