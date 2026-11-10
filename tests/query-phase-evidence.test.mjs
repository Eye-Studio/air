import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyQueryDepthEvidence} from '../tools/pack-query-depth-evidence.mjs';
import {summarizeDirectShadowFrameTiming} from '../tools/helpers/direct-shadow-frame-timing.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const archive = await readFile(new URL('../docs/evidence/direct-query-phases-20261110/qualification.zip', import.meta.url));
assert.equal(sha(archive), 'c8417d46eabf7d95745fecb7dc45c3af0eb565a37372fddb41ceac473566fff4');
const blobs = unzipSync(archive), index = JSON.parse(Buffer.from(blobs['index.json']));
const read = async key => {
  const pin = index.entries[key]; assert.ok(pin, key);
  const bytes = Buffer.from(blobs['blobs/' + pin.sha256]);
  assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256); return bytes;
};

test('actual phase-pruned Direct retains 56 exact outputs and 26 exact local cases with six error controls', async () => {
  const result = await verifyQueryDepthEvidence(read);
  assert.equal(result.records, 56);
  assert.equal(result.schedule.length, 18);
  assert.equal(result.line.exactCases, 26); assert.equal(result.line.negativeCases, 6);
  assert.equal(result.inheritedLocalEvidenceSha256, undefined, 'Local GPU execution is new, not inherited');
  assert.deepEqual(result.line.cases.filter(c => c.name.startsWith('near-line-')).map(c => c.clearPoisonWitnesses), [0,68,0]);
  const report = JSON.parse(await read('probe/report.json'));
  const timing = summarizeDirectShadowFrameTiming(report.records.filter(r => [0,2,3,-1].includes(r.mode)));
  assert.equal(timing.accepted, false);
  assert.deepEqual(timing.modes.map(m => m.accepted), [false,true,false,false]);
  assert.equal(result.promotionAccepted, false);
});

test('current phase optimizer produces the executed modules and schedules without activating the runtime factory', async () => {
  const h = await loadRayTransport('direct'), api = h.window.EngineDirectQueryComposer;
  const create = params => {
    const b = api.composeOptimizedClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray, params));
    const c = api.optimizeClearQueryPhases(b);
    assert.deepEqual(c.files, b.files); return {b,c};
  };
  const {b,c} = create(JSON.parse(await read('probe/direct-params.json')));
  assert.equal(b.manifest.executionStageIds.length, 19);
  assert.deepEqual(JSON.parse(JSON.stringify(c.manifest)), JSON.parse(await read('probe/candidate-manifest.json')));
  for (const stage of c.manifest.stageCatalog)
    assert.equal(c.files[stage.file], (await read('probe/candidate-' + stage.id + '.wgsl')).toString());
  const micro = create({maxSpheres:32,worldGeometry:true,globalRelief:false,orbitalGeometry:false,
    primaryWater:false,lineLighting:true,cloudTransport:false,pruneStageFunctions:true,proPrimarySkyMiss:true}).c;
  assert.deepEqual(JSON.parse(JSON.stringify(micro.manifest)), JSON.parse(await read('line/probe/manifest.json')));
  for (const stage of micro.manifest.stageCatalog.filter(s => s.id.startsWith('directShadow') || s.id === 'directLighting'))
    assert.equal(micro.files[stage.file], (await read('line/probe/' + stage.id + '.wgsl')).toString());
});

test('exact output alone cannot hide a forged extra query omission', async () => {
  const report = JSON.parse(await read('probe/report.json'));
  report.records.find(r => r.name === 'candidate' && r.mode === 0 && r.sample === 0).dispatches.splice(6, 1);
  await assert.rejects(verifyQueryDepthEvidence(key => key === 'probe/report.json'
    ? Buffer.from(JSON.stringify(report)) : read(key)), /AssertionError/);
});

test('reauthenticated schedule metadata cannot remove a required character phase', async () => {
  const manifest = JSON.parse(await read('probe/candidate-manifest.json'));
  manifest.executionStageIds = manifest.executionStageIds.filter(id => id !== 'directShadowCharacter');
  const bytes = Buffer.from(JSON.stringify(manifest)), report = JSON.parse(await read('probe/report.json'));
  report.pins['candidate-manifest.json'] = {bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifyQueryDepthEvidence(key => key === 'probe/candidate-manifest.json' ? bytes
    : key === 'probe/report.json' ? Buffer.from(JSON.stringify(report)) : read(key)), /AssertionError/);
});

test('local retained poison proof is checked from raw words rather than claimed counts', async () => {
  const key = 'line/probe/near-line-boundary-candidate.bin', bytes = Buffer.from(await read(key));
  let offset = -1;
  for (let i = 0; i < 91; i++) {
    const lane = i * 464 + 48 + 2 * 32;
    if (bytes.readUInt32LE(lane + 28) === 4 && bytes.readUInt32LE(lane) === 0x7fc01234) { offset = lane; break; }
  }
  assert.ok(offset >= 0); bytes.writeUInt32LE(0, offset);
  await assert.rejects(verifyQueryDepthEvidence(name => name === key ? bytes : read(name)), /AssertionError/);
});
