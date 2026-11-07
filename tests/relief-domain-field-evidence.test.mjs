import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { assessReliefDomainFieldRows } from '../tools/relief-domain-field-evidence.mjs';
const load = path => gunzipSync(readFileSync(new URL('../docs/evidence/' + path, import.meta.url)), { maxOutputLength: 8 * 1024 * 1024 });
const raw = load('relief-world-domain-field-20261107/report.json.gz');
assert.equal(createHash('sha256').update(raw).digest('hex'), 'b1a61aadfd8b895d5379887b3eb7601e5a7742dc269f3b605c4a13df569f88c3');
const report = JSON.parse(raw);
const pinned = path => { const bytes = load(path); assert.equal(createHash('sha256').update(bytes).digest('hex'), report.pins[path]); return bytes; };
const inputs = {
  cohort: JSON.parse(pinned('relief-segment-cover-20261106/cohort.json.gz')),
  cases: JSON.parse(pinned('relief-geographic-observer-20261107/cases.json.gz')),
  normal: pinned('relief-geographic-observer-20261107/normal.bin.gz'), changed: pinned('relief-geographic-observer-20261107/changed.bin.gz'),
  stats: pinned('relief-step-overlap-20261107/normal-stats.bin.gz'), steps: pinned('relief-step-overlap-20261107/normal-steps.bin.gz'),
};
test('shared evidence reproduces old counts and zero-escape nonvacuity', () => {
  const r = assessReliefDomainFieldRows({ ...inputs, rows: report.model.rows });
  assert.equal(r.ok, true); assert.deepEqual(r.model.normal, report.model.normal);
  assert.deepEqual(r.observations, report.observations); assert.deepEqual(r.overlap, report.overlap.all);
});
test('sparse, duplicate, missing owners and manually toggled decisions reject', () => {
  const rows = structuredClone(report.model.rows); delete rows[0];
  assert.throws(() => assessReliefDomainFieldRows({ ...inputs, rows }));
  assert.throws(() => assessReliefDomainFieldRows({ ...inputs, rows: [...report.model.rows, report.model.rows[0]] }));
  assert.throws(() => assessReliefDomainFieldRows({ ...inputs, rows: report.model.rows.slice(1) }));
  const altered = structuredClone(report.model.rows), row = altered.find(r => r.field);
  row.positiveInModel = !row.positiveInModel;
  assert.throws(() => assessReliefDomainFieldRows({ ...inputs, rows: altered }));
});
test('all-unresolved evidence is safe but explicitly not successful', () => {
  const rows = report.model.rows.map(r => ({ ...r, field: null, radial: null, height: null, positiveInModel: false }));
  const r = assessReliefDomainFieldRows({ ...inputs, rows });
  assert.equal(r.gates.safetyPassed, true); assert.equal(r.gates.nonVacuous, false); assert.equal(r.ok, false);
});
