import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {buildReliefActorContextSource} from '../tools/helpers/relief-actor-context-source.mjs';
const root = new URL('../docs/evidence/relief-actor-context-20261112/', import.meta.url);
const read = name => readFileSync(new URL(name, root));
const json = name => JSON.parse(read(name));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('retained actor-context execution is exact but has no observed speed win', () => {
  assert.equal(json('owner.json').code, 1);
  const source = read('budget-canonical-atmosphere.wgsl').toString();
  assert.equal(read('budget-candidate-atmosphere.wgsl').toString(), buildReliefActorContextSource(source));
  const hdr = json('hdr-view-horizon.json');
  assert.equal(hdr.actorContext.byteExact, true);
  const a = read('hdr-view-horizon-canonical.bin'), b = read('hdr-view-horizon-candidate.bin');
  assert.equal(a.length, 512 * 320 * 8);
  assert.ok(a.equals(b));
  assert.equal(sha(a), hdr.raw.canonicalSha256);
  assert.equal(sha(b), hdr.raw.candidateSha256);
  const raw = read('stage-times-view-horizon.bin');
  const t = Array.from({length: 4}, (_, i) => raw.readBigUInt64LE(i * 8));
  assert.ok(t[0] < t[1] && t[1] <= t[2] && t[2] < t[3]);
  const timing = json('stage-times-view-horizon.json');
  assert.equal(timing.canonicalMs, Number(t[1] - t[0]) / 1e6);
  assert.equal(timing.candidateMs, Number(t[3] - t[2]) / 1e6);
  assert.ok(timing.candidateMs > timing.canonicalMs);
});

test('zero-duration sky capture remains a failure, not an accepted timing', () => {
  const failure = json('pair-view-sky-failed.json');
  assert.equal(failure.passed, false);
  const raw = read('pair-view-sky-failed.bin');
  assert.equal(raw.length, 32);
  assert.equal(raw.readBigUInt64LE(16), raw.readBigUInt64LE(24));
  assert.match(failure.errors.join('\n'), /quantized zero/);
});
