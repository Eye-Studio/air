import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readPointPairRhiEvidence} from '../tools/point-pair-rhi-evidence.mjs';
const evidence = loadRocketEvidence(new URL('../docs/evidence/point-pair-atmosphere-only-20261112/', import.meta.url), []);
const read = name => evidence.blob(evidence.archive.cases.rhi.files[name]);
const verify = overrides => readPointPairRhiEvidence('', {read: async name => overrides?.[name] ?? read(name)});
const change = (name, edit) => {
  const value = JSON.parse(read(name)); edit(value);
  return {[name]: Buffer.from(JSON.stringify(value))};
};

test('single-pipeline capture preserves actual gain and all three failed gates', async () => {
  assert.equal(evidence.manifest.sha256, '0f635be1eaeb03278f917fc48342984cd8294716b854b8549251a441e750b579');
  const report = await verify();
  assert.deepEqual(report, evidence.manifest.result);
  assert.equal(report.accepted, false);
  assert.equal(report.horizonMaterialGain, true);
  assert.deepEqual(report.pipelineUse.map(p => p.entryPoint), ['atmosphereMain']);
  assert.ok(report.pipelineUse[0].executed);
  assert.deepEqual(report.states.filter(s => !s.accepted).map(s => s.name), ['sun-10-sky', 'sun-0-ground', 'sun--5-horizon']);
  const horizon = report.states.find(s => s.name === 'sun-0-horizon');
  assert.equal(horizon.canonical.medianMs, 98.435072);
  assert.equal(horizon.candidate.medianMs, 64.88064);
});

test('subset identity and actual execution cannot be forged into another qualification', async () => {
  await assert.rejects(verify(change('probe/point-pair-pipelines.json', v => delete v.selectedEntryPoints)));
  await assert.rejects(verify(change('probe/input-settings.json', v => delete v.pointPairAtmosphereOnly)));
  await assert.rejects(verify(change('probe/point-pair-runtime.json', v => v.pipelines[0].setCounts.candidate = 0)));
  await assert.rejects(verify(change('probe/frame-pair-view-ground.json', v => delete v.pointPairAtmosphereOnly)));
});
