import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { buildOverviewReliefFixture } from '../tools/overview-relief-fixture.mjs';
const data = encodeGlobalRelief(8, 4, Float32Array.from({ length: 32 }, (_, i) => Math.sin(i) * 900));
test('overview query fixture owns real encoded data, independent flat-height control and bounded cases', async () => {
  const { fixture: f, packet } = await buildOverviewReliefFixture(data);
  assert.equal(f.count, 304); assert.equal(f.rays.length, f.count * 12);
  assert.equal(packet.length, 48); assert.equal(f.uniforms.length, 124);
  assert.match(f.sources.reference, /globalReliefPointLocalTrace/);
  assert.doesNotMatch(f.sources.candidate, /globalReliefPointLocalTrace/);
  assert.match(f.sources.omittedHeight, /return 0.0;/);
  assert.notEqual(f.hashes.candidate, f.hashes.omittedHeight);
  assert.match(f.scope, /Not captured game rays/);
});
const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates reference, specialized and negative-control query modules', { skip: !validator }, async () => {
  const { fixture } = await buildOverviewReliefFixture(data);
  for (const code of Object.values(fixture.sources)) {
    const r = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(r.error); assert.equal(r.status, 0, r.stdout + r.stderr);
  }
});
