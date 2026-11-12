import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const root = new URL('../docs/evidence/atmosphere-bounded-cooperative-full-20261112/', import.meta.url);
const read = name => readFileSync(new URL(name, root));
const json = name => JSON.parse(read(name));

test('cooperative capture preserves exact image but rejects observed speed regression', () => {
  assert.equal(json('owner.json').code, 0);
  assert.equal(json('report.json').passed, true);
  const raw = read('stage-times-sun-0-horizon.bin');
  assert.equal(raw.length, 32);
  const t = Array.from({length: 4}, (_, i) => raw.readBigUInt64LE(i * 8));
  assert.ok(t[0] < t[1] && t[1] <= t[2] && t[2] < t[3]);
  const timing = json('stage-times-sun-0-horizon.json');
  assert.equal(timing.canonicalMs, Number(t[1] - t[0]) / 1e6);
  assert.equal(timing.candidateMs, Number(t[3] - t[2]) / 1e6);
  assert.ok(timing.candidateMs > timing.canonicalMs * 2);
  const counts = read('cooperative-queries-sun-0-horizon.bin');
  assert.equal(counts.length, 512 * 320 * 4);
  let sum = 0;
  for (let i = 0; i < counts.length; i += 4) {
    const n = counts.readUInt32LE(i);
    assert.ok(n <= 12);
    sum += n;
  }
  assert.equal(sum, 174572);
  const hdr = json('hdr-sun-0-horizon.json');
  assert.equal(hdr.queryAttribution.byteExact, true);
  assert.equal(hdr.raw.canonicalSha256, hdr.raw.candidateSha256);
  assert.equal(hdr.raw.canonicalSha256, 'ea999138c758bbf1ec863bcc3ee7e4d875700eabc0ab103588c6b1fb5be04b01');
});
