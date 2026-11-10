import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { buildSunlessAtmosphereFixture, verifySunlessGpuReport } from '../tools/sunless-atmosphere-gpu.mjs';

const archive = await readFile(new URL('../docs/evidence/sunless-atmosphere-20261110/gpu.zip', import.meta.url));
assert.equal(createHash('sha256').update(archive).digest('hex'), '24d5f15003a939981a255eace82968ab44c14f9ef055ec53cd8e773b37ca0a81');
const files = unzipSync(archive);
const read = name => { assert.ok(files[name], name); return Buffer.from(files[name]); };

test('actual GPU solar-query counters change without changing any physical output bits', async () => {
  const owner = JSON.parse(read('owner.json'));
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  assert.equal(owner.signal, null); assert.equal(owner.killError, null);
  assert.equal(read('stderr.log').length, 0);
  const witnesses = [];
  for (const point of [false, true]) for (const negative of [false, true]) {
    const name = `${point ? 'point' : 'camera'}-${negative ? 'negative' : 'zero'}`;
    const prefix = 'probe/' + name + '/';
    const fixture = await buildSunlessAtmosphereFixture({ point, negative });
    const report = JSON.parse(read(prefix + 'report.json'));
    assert.deepEqual(report.expected, fixture.expected);
    for (const [variant, source] of [['current', fixture.source], ['unoptimized', fixture.mutant]]) {
      assert.equal(read(prefix + variant + '.wgsl').toString(), source);
      const bytes = read(prefix + variant + '.bin');
      assert.equal(bytes.length, 1024);
      const values = Array.from(new Float32Array(bytes.buffer, bytes.byteOffset, 256));
      assert.deepEqual(values, report.planes[variant].values);
      assert.equal(fixture.compare(values), variant === 'current');
    }
    witnesses.push({ name, ...await verifySunlessGpuReport(report) });
    const corrupt = structuredClone(report);
    // A cached/forged zero-query result cannot erase physical extinction.
    corrupt.planes.current.values[13 * 16 + 4] = 1;
    await assert.rejects(verifySunlessGpuReport(corrupt));
  }
  assert.deepEqual(witnesses, JSON.parse(read('probe/witnesses.json')));
});
