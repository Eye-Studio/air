import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildResumableReliefFixture } from '../tools/resumable-relief-fixture.mjs';
import { buildReliefRangeProbeFixture } from '../tools/relief-range-probe-fixture.mjs';

const fixture = await buildReliefRangeProbeFixture();
test('probe retains exact canonical source, packets and rays without installing a solver optimization', async () => {
  const base = await buildResumableReliefFixture();
  assert.deepEqual(fixture.cases.slice(0, base.cases.length), base.cases); assert.deepEqual(fixture.scenarios, base.scenarios);
  assert.equal(fixture.originalCases, base.cases.length); assert.ok(fixture.cases.length > base.cases.length);
  assert.ok(fixture.cases.every(row => row.length === 8 && row.every(Number.isFinite)));
  const prefix = base.sources[0].slice(0, base.sources[0].indexOf('struct RayCase'));
  assert.equal(fixture.costReferenceSource, base.sources[0]);
  assert.equal(fixture.costScenarioIndex, -1);
  for (const source of fixture.sources) assert.equal(source.slice(0, prefix.length), prefix);
  assert.equal(fixture.sources.length, 2); assert.equal(fixture.samples, 17);
  assert.match(fixture.sources[0], /sample<17u/);
  assert.match(fixture.sources[0], /if\(!reliefProbeFinite\(vec4f\(c,altitude,field\)\)\)/);
  assert.match(fixture.sources[0], /bitcast<vec4u>\(v\)&vec4u\(0x7f800000u\)/);
  assert.match(fixture.sources[1], /globalRelief\[0\]!=3.0/);
  assert.match(fixture.sources[1], /coords.y>=upper.x\|\|coords.w>=upper.y/);
  assert.match(fixture.sources[1], /segment==0.0/);
  assert.match(fixture.scope, /no traversal change/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('both full standalone sampled enclosure modules pass actual Naga, not GPU or proof acceptance', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  for (const source of fixture.sources) {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

test('manual page poisons complete outputs, checks unknown coverage and omission/repair before releasing GPU resources', () => {
  const page = readFileSync(new URL('./relief-range-probe-gpu.html', import.meta.url), 'utf8');
  for (const text of ['fill(NaN)', 'readback.unmap()', '15000', 'controlValidViolations', 'repairBitDifferences',
    'assessReliefRangeProbe', 'inspectReliefRangeProbe', 'device?.destroy()', 'for(const b of buffers)b.destroy()']) {
    assert.ok(page.includes(text), text);
  }
  assert.ok(page.includes("requiredFeatures:adapter.features.has('timestamp-query')"));
  assert.ok(page.includes('workgroups:[Math.ceil(n/32),Math.ceil(n/32)]'));
  assert.ok(page.includes('Containment gate must pass before overhead timing'));
});
