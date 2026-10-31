import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildDeferredGlobalNormalFixture } from '../tools/deferred-global-normal-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyDeferredGlobalNormalSource } from '../tools/candidates/deferred-global-normal.mjs';

const fixture = await buildDeferredGlobalNormalFixture();
test('bounded JSON owns 1344 branch rows, separate counters, fixed output/index markers', async () => {
  assert.equal(fixture.count, 1344);
  assert.equal(fixture.cases.length, 1344 * 8);
  assert.equal(fixture.dispatchWorkgroups, 42);
  assert.ok(fixture.cases.every(Number.isFinite));
  assert.ok(JSON.stringify(fixture).length < 1024 * 1024);
  assert.deepEqual(JSON.parse(JSON.stringify(fixture)).layout, fixture.layout);
  const next = await buildDeferredGlobalNormalFixture();
  fixture.cases[0] = 123;
  assert.equal(next.cases[0], 0);
  fixture.cases[0] = 0;
  for (const words of Object.values(fixture.outputs)) {
    assert.equal(words.length, fixture.count * 8);
    for (let i = 0; i < fixture.count; i++) {
      assert.equal(words[i * 8 + 6], i);
      assert.equal(words[i * 8 + 7], fixture.layout.completion);
    }
  }
  assert.ok(fixture.labels.some(x => x.root === 0.005));
  assert.ok(fixture.labels.some(x => Object.is(x.root, -0)));
});

test('sources contain exact guarded old/transformed bodies and actual relief wrapper', async () => {
  const { manifest, ray, builder } = await loadRayTransport('specular');
  const g = manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, worldGeometry: true,
    globalRelief: true, primaryWater: false, cloudTransport: false });
  const source = g.files['specular-expand.wgsl'];
  const changed = applyDeferredGlobalNormalSource(source, builder.functionRange);
  assert.ok(fixture.sources.reference.includes(builder.functionRange(source, 'intersectGravityBodyHit').text));
  assert.ok(fixture.sources.candidate.includes(builder.functionRange(changed, 'intersectGravityBodyHit').text));
  for (const text of Object.values(fixture.sources)) {
    assert.ok(text.includes(builder.functionRange(source, 'intersectGlobalRelief').text));
    assert.equal((text.match(/@compute/g) || []).length, 1);
    assert.match(text, /normalCalls = 0u/);
    assert.doesNotMatch(text, /timestamp|performance|onSubmittedWorkDone/);
  }
});

test('independent expected branch values agree while both normal controls discriminate', () => {
  let omitted = 0, wrong = 0, saved = 0, globalWinners = 0, explicitWinners = 0;
  for (let i = 0; i < fixture.count; i++) {
    const a = fixture.outputs.reference.slice(i * 8, i * 8 + 8);
    const b = fixture.outputs.candidate.slice(i * 8, i * 8 + 8);
    assert.deepEqual(a.slice(0, 5), b.slice(0, 5));
    saved += a[5] - b[5];
    const bits = v => new Uint32Array(new Float32Array([v]).buffer)[0];
    const globalWinner = b[1] === bits(12) || b[1] === bits(14);
    const explicitWinner = b[1] === bits(101);
    globalWinners += Number(globalWinner); explicitWinners += Number(explicitWinner);
    const c = fixture.outputs.omittedNormal.slice(i * 8, i * 8 + 5);
    const d = fixture.outputs.wrongOwner.slice(i * 8, i * 8 + 5);
    if (globalWinner) { assert.notDeepEqual(c, b.slice(0, 5)); omitted++; }
    if (JSON.stringify(d) !== JSON.stringify(b.slice(0, 5))) { assert.ok(explicitWinner); wrong++; }
  }
  assert.ok(saved > 100 && omitted > 0 && wrong > 0 && globalWinners > 0 && explicitWinners > 0);
});

const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates all four selected diagnostic shaders', { skip: !validator }, () => {
  for (const input of Object.values(fixture.sources)) {
    const result = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
