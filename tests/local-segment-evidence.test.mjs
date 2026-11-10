import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyQueryDepthEvidence} from '../tools/pack-query-depth-evidence.mjs';
import {summarizeDirectShadowFrameTiming} from '../tools/helpers/direct-shadow-frame-timing.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {boundDirectLocalReliefQueries} from '../tools/research/direct-local-segment.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const archive = await readFile(new URL('../docs/evidence/direct-local-segment-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'45763941580d875db516d4ced5674f973d3cdd8e77ca3286dc8075b522580ce2');
const blobs = unzipSync(archive),index = JSON.parse(Buffer.from(blobs['index.json']));
const read = async key => {
  const pin = index.entries[key]; assert.ok(pin,key);
  const bytes = Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes); assert.equal(sha(bytes),pin.sha256); return bytes;
};
const forged = async (name,bytes) => {
  const report = JSON.parse(await read('probe/report.json'));
  report.pins[name] = {bytes:bytes.length,sha256:sha(bytes)};
  return key => key === 'probe/'+name ? bytes : key === 'probe/report.json'
    ? Buffer.from(JSON.stringify(report)) : read(key);
};

test('finite local rays retain 56 whole Direct images and 26624 actual relief shadow decisions',async () => {
  const result = await verifyQueryDepthEvidence(read);
  assert.equal(result.records,56);
  assert.deepEqual([result.segmentProbe.tests,result.segmentProbe.blocked,result.segmentProbe.shortened,result.segmentProbe.misses],
    [26624,3520,3296,11648]);
  assert.equal(result.inheritedLocalEvidenceSha256,'c8417d46eabf7d95745fecb7dc45c3af0eb565a37372fddb41ceac473566fff4');
  assert.match(result.localEvidenceScope,/not new line-frame GPU proof/);
  const report = JSON.parse(await read('probe/report.json'));
  const timing = summarizeDirectShadowFrameTiming(report.records.filter(r => [0,2,3,-1].includes(r.mode)));
  assert.deepEqual(timing.modes.map(m => m.accepted),[true,true,false,false]);
  assert.equal(timing.accepted,false); assert.equal(result.promotionAccepted,false);
});

test('current candidate is the executed shared body; runtime convenience factory remains unchanged',async () => {
  const h = await loadRayTransport('direct'),api = h.window.EngineDirectQueryComposer;
  const base = h.manifest.buildDirectTransportWGSL(h.ray,JSON.parse(await read('probe/direct-params.json')));
  const b = api.composeOptimizedClearDirectTransport(base),c = api.optimizeClearQueryPhases(b);
  const candidate = boundDirectLocalReliefQueries(c,{functionRange:h.builder.functionRange});
  assert.equal(b.manifest.localReliefSegment,undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(candidate.manifest)),JSON.parse(await read('probe/candidate-manifest.json')));
  for (const stage of candidate.manifest.stageCatalog)
    assert.equal(candidate.files[stage.file],(await read('probe/candidate-'+stage.id+'.wgsl')).toString());
});

test('reauthenticated lost blocker cannot hide behind the claimed zero-error matrix',async () => {
  const reference = await read('probe/segment-reference.bin');
  const bytes = Buffer.from(await read('probe/segment-candidate.bin'));
  let changed = false;
  for (let n = 0;n < 2048 && !changed;n++) for (let i = 0;i < 13;i++) {
    const at = (n*13+i)*464,root = reference.readFloatLE(n*464),end = bytes.readFloatLE(at+60);
    if (root>Math.fround(.015)&&root<end) { bytes.writeFloatLE(-1,at); changed = true; break; }
  }
  assert.ok(changed);
  await assert.rejects(verifyQueryDepthEvidence(await forged('segment-candidate.bin',bytes)),/AssertionError/);
});

test('reauthenticated non-local control must retain the original root bit for bit',async () => {
  const bytes = Buffer.from(await read('probe/segment-control.bin'));
  bytes.writeUInt32LE(bytes.readUInt32LE(0)^1,0);
  await assert.rejects(verifyQueryDepthEvidence(await forged('segment-control.bin',bytes)),/AssertionError/);
});

test('claimed early exits are recomputed from raw roots, not trusted as report counters',async () => {
  const report = JSON.parse(await read('probe/segment-probe.json')); report.shortened++;
  await assert.rejects(verifyQueryDepthEvidence(await forged('segment-probe.json',Buffer.from(JSON.stringify(report)))),/AssertionError/);
});
