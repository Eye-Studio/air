import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildReliefDomainCacheProducer } from '../tools/relief-domain-cache-producer.mjs';
import { encodeReliefDomainCacheAdmission, RELIEF_DOMAIN_CACHE_ABI } from '../tools/relief-domain-cache-abi.mjs';
const { window } = await loadRayTransport('specular'), selector = window.EngineWgslModuleSelector;
const load = path => gunzipSync(readFileSync(new URL('../docs/evidence/' + path, import.meta.url)), { maxOutputLength: 4 * 1024 * 1024 });
const reference = JSON.parse(load('relief-step-overlap-20261107/stages.json.gz')).reference;
const rawFrame = load('relief-radial-domain-gpu-20261107/frame.bin.gz');
const pointFrame = Float32Array.from({ length: 32 }, (_, i) => rawFrame.readFloatLE(i * 4));
const grid = { width: 32, height: 16, stride: 8, coordinate: { x: [33, 479], y: [33, 479] } };
test('cache identity packet is exact bounded little-endian data, never ray tables', () => {
  const bytes = encodeReliefDomainCacheAdmission({ frameTag: 0xffffffff, sourceTag: 2, queryCount: 12, slotsPerQuery: 64 });
  assert.deepEqual(Array.from({ length: 4 }, (_, i) => bytes.readUInt32LE(i * 4)), [0xffffffff,2,12,64]);
  assert.equal(RELIEF_DOMAIN_CACHE_ABI.headerStride, 64); assert.equal(RELIEF_DOMAIN_CACHE_ABI.recordStride, 32);
  for (const patch of [{ frameTag: 0 }, { sourceTag: 0 }, { queryCount: 0 }, { slotsPerQuery: 129 }, { frameTag: 2 ** 32 }]) {
    assert.throws(() => encodeReliefDomainCacheAdmission({ frameTag: 1, sourceTag: 1, queryCount: 12, slotsPerQuery: 64, ...patch }));
  }
});
test('producer excludes the root loop, consumes real rays/source and emits versioned bounded domains', () => {
  const before = structuredClone(reference), stage = buildReliefDomainCacheProducer(reference, selector, { pointFrame, grid });
  assert.deepEqual(reference, before);
  assert.deepEqual(stage.bindGroups.map(g => g.entries.map(e => e.binding)), [[0,18],[],[],[0,6,9,10,11]]);
  assert.equal(stage.entryPoint, 'qaDomainCacheMain');
  assert.equal((selector.maskStageComments(stage.code).match(/@compute/g) || []).length, 1);
  assert.match(stage.code, /@compute @workgroup_size\(64,1,1\)\nfn qaDomainCacheMain/);
  assert.doesNotMatch(selector.maskStageComments(stage.code), /fn (?:intersectGlobalReliefDistance|globalReliefTraceSample|bodyQueryMain)\(/);
  assert.match(stage.code, /let query = bodyQueries\[rayId\]/);
  assert.match(stage.code, /qaInlineWorldDomain\(QaWorldInput\(ro,lo,rd,hi\)\)/);
  assert.match(stage.code, /vec4u\(admission.frameTag,admission.sourceTag,rayId,1u\)/);
  assert.match(stage.code, /id >= rayCount \* admission.slotsPerQuery/);
  assert.match(stage.code, /slot >= count/);
  assert.match(stage.code, /qaInlineBroadSupported\(world\)/);
  assert.equal(stage.manifest.performanceAccepted, false); assert.equal(stage.manifest.hostGenerationOwnershipRequired, true);
  const altered = pointFrame.slice(); altered[16] += 64;
  assert.equal(buildReliefDomainCacheProducer(reference, selector, { pointFrame: altered, grid }).code, stage.code);
});
