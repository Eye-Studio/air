import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildReliefRangeJumpFixture } from '../tools/relief-range-jump-fixture.mjs';
import { buildResumableReliefFixture } from '../tools/resumable-relief-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { installReliefRangeInitialJump } from '../tools/candidates/relief-range-initial-jump.mjs';
import { transformSync } from 'esbuild';

const fixture = await buildReliefRangeJumpFixture({ timing: true });
test('experimental initial jump retains canonical scalar fallback, field and step budgets', async () => {
  const base = await buildResumableReliefFixture();
  assert.equal(fixture.sources[0], base.sources[0]); assert.deepEqual(fixture.scenarios, base.scenarios);
  assert.equal(fixture.initialJumpProbe, true); assert.equal(fixture.timeDespiteBitDifferences, true);
  const { builder } = await loadRayTransport('specular');
  const canonical = builder.functionRange(base.sources[0], 'intersectGlobalReliefDistance').text;
  const changed = builder.functionRange(fixture.sources[1], 'intersectGlobalReliefDistance').text;
  const start = changed.indexOf('  if (globalRelief[0] == 3.0 && f > 16.0) {');
  const end = changed.indexOf('  for (var i = 0; i < stepLimit;', start);
  assert.ok(start > 0 && end > start);
  assert.equal(changed.slice(0, start) + changed.slice(end), canonical);
  for (const name of ['globalReliefField', 'pointHeightCoordinate', 'pointHeightSample']) {
    assert.equal(builder.functionRange(fixture.sources[1], name).text, builder.functionRange(base.sources[0], name).text);
  }
  assert.throws(() => installReliefRangeInitialJump(fixture.sources[1], builder.functionRange), /Unmodified/);
  assert.throws(() => installReliefRangeInitialJump(base.sources[0].replace('var t = tEnter;', 'var t = tEnter + 1.0;'), builder.functionRange), /drift/);
  assert.throws(() => installReliefRangeInitialJump(base.sources[0].replace('let tt = dot(tangent, tangent);', 'let tt = dot(tangent, tangent) + 1.0;'), builder.functionRange), /source drift/);
  assert.match(changed, /proposed > min\(t \+ canonicalStep, tExit\)/);
  assert.match(changed, /reliefRangeInitialJumpCount = 1025u/);
  assert.ok(changed.indexOf('let proposedTrace') < changed.indexOf('t = proposed;'));
  assert.match(changed, /bitcast<vec4u>\(proposedTrace\)/);
  assert.match(changed, /proposedTrace.y > 0.0 && proposedTrace.z > 0.0/);
  assert.match(changed, /proposedTrace.w == 0.0 \|\| proposedTrace.w == 1.0/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('experimental jump module validates with actual Naga, not acceptance of its empirical envelope', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  const result = spawnSync(validator, [], { input: fixture.sources[1], encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('manual GPU pages remain syntactically valid modules after optional diagnostics', () => {
  for (const file of ['relief-range-probe-gpu.html', 'resumable-relief-gpu.html']) {
    const page = readFileSync(new URL(file, import.meta.url), 'utf8');
    const script = page.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
    assert.ok(script); assert.doesNotThrow(() => transformSync(script, { loader: 'js', format: 'esm' }));
  }
});
