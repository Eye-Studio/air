import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

const bytes = readFileSync(new URL('../docs/evidence/rocket-compile-isolation-20261110/probes.zip', import.meta.url));
assert.equal(bytes.length, 87448);
assert.equal(createHash('sha256').update(bytes).digest('hex'), 'a4946b4cc40eae8db5793ce2d8161e5597926655651bdca0a31686e3f75eab08');
const files = unzipSync(bytes);
const read = (folder, leaf) => {
  const value = files[`rocket-${folder}-20261110/${leaf}`];
  assert.ok(value, `${folder}/${leaf}`);
  return Buffer.from(value);
};
const json = (folder, leaf) => JSON.parse(read(folder, leaf));
const sha = value => createHash('sha256').update(value).digest('hex');

test('retained timeout terminated its exact child, not a successful shader or frame', () => {
  const folder = 'unlit-direct-bounded', owner = json(folder, 'owner.json');
  assert.equal(owner.deadlineExpired, true);
  assert.equal(owner.passed, false);
  assert.equal(owner.signal, 'SIGKILL');
  assert.equal(owner.killError, null);
  const deadline = json(folder, 'deadline.json');
  assert.equal(deadline.sha256, sha(read(folder, 'executed.wgsl')));
  assert.equal(deadline.passed, false);
  assert.equal(deadline.deadlineExpired, true);
  assert.equal(deadline.adapter.vendor, 'nvidia');
});

test('mislabeled first query probe is explicitly the unchanged baseline, never decomposition evidence', () => {
  const folder = 'single-query-bounded';
  assert.equal(sha(read(folder, 'executed.wgsl')), sha(read('unlit-direct-bounded', 'executed.wgsl')));
  assert.match(read(folder, 'executed.wgsl').toString(), /color = shadeLocalInternal\(camPos, rd, hit/);
});

test('actual query variants compile preserved canonical body without pretending to render a scene', () => {
  const hashes = new Set();
  for (const folder of ['single-query-v2-bounded', 'body-query-bounded']) {
    const report = json(folder, 'report.json'), owner = json(folder, 'owner.json');
    const code = read(folder, 'executed.wgsl');
    hashes.add(sha(code));
    assert.equal(report.sha256, sha(code));
    assert.equal(report.passed, true);
    assert.equal(report.compileOnly, true);
    assert.equal(report.image, false);
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.diagnostics, []);
    assert.equal(owner.passed, true);
    assert.equal(owner.deadlineExpired, false);
    assert.ok(report.phases.find(p => p.name === 'pipeline').ms < 60000);
    assert.doesNotMatch(code.toString(), /fn shadeLocalInternal\(/);
  }
  assert.equal(hashes.size, 2);
  assert.equal(json('body-query-bounded', 'request.json').entryPoint, 'bodyQueryMain');
});
