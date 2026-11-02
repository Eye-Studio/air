import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeConformingReliefField } from '../tools/conforming-relief-field-fixture.mjs';
import { hash } from '../tools/planet-mesh-seed-fixture.mjs';

const COUNT = 40;
const MARKER = 1234567;

function setup() {
  const shader = 'synthetic canonical field analyzer input, not GPU evidence';
  const fixture = {
    schema: 1,
    source: { packetSha256: 'a'.repeat(64), pointSha256: 'b'.repeat(64),
      geometryMethod: 'conforming-canonical-local-v1' },
    shaderSha256: hash(shader), canonicalSha256: 'c'.repeat(64),
    cases: ['near', 'far'].map(name => ({ name, count: COUNT })),
    gates: { maximumFieldDifferenceMeters: .02, minimumOmittedPointFailures: 32 },
    scope: 'Synthetic analyzer coverage only; no GPU, image or FPS evidence',
  };
  const references = fixture.cases.map((_, k) =>
    Array.from({ length: COUNT }, (_, i) => i === 0 ? 0 : (i - 20) / 8 + k));
  const report = {
    status: 'GPU_COMPLETE', phase: 'disposed', errors: [],
    fixtureSha256: hash(JSON.stringify(fixture, null, 2)), shaderSha256: hash(shader),
    source: structuredClone(fixture.source),
    cases: fixture.cases.map((spec, k) => ({
      name: spec.name, omittedNonfinite: COUNT * 8,
      values: references[k].flatMap((value, i) => [value, 100 + i, -20, 3, i, MARKER, 0, 1]),
      parentValues: references[k].flatMap((value, i) => [value + 1, 100 + i, -20, 3, i, MARKER, 1, 1]),
    })),
  };
  return { report, expected: { fixture, shader, references } };
}

function analyze({ report, expected }) {
  return analyzeConformingReliefField(report, expected);
}

function refreshFixtureHash(input) {
  input.report.fixtureSha256 = hash(JSON.stringify(input.expected.fixture, null, 2));
}

test('two complete 40-row cases pass with exact diagnostics and no input mutation', () => {
  const input = setup(), before = structuredClone(input);
  assert.deepEqual(analyze(input), {
    status: 'PASS', limitMeters: .02, scope: input.expected.fixture.scope,
    cases: ['near', 'far'].map(name => ({ name, count: COUNT, failures: 0,
      omittedPointFailures: COUNT, maximumFieldDifferenceMeters: 0, pass: true })),
  });
  assert.deepEqual(input, before);
});

test('incomplete, errored or undisposed GPU reports cannot pass', () => {
  for (const [key, value] of [
    ['status', 'RUNNING'], ['status', 'ERROR'], ['status', undefined],
    ['phase', 'dispatch far'], ['phase', undefined],
    ['errors', ['validation error']], ['errors', undefined], ['errors', {}],
  ]) {
    const input = setup(); input.report[key] = value;
    assert.throws(() => analyze(input), /provenance\/completion/, `${key}=${JSON.stringify(value)}`);
  }
});

test('fixture, shader and deep source provenance must match independently', () => {
  for (const mutate of [
    input => { input.report.fixtureSha256 = '0'.repeat(64); },
    input => { input.report.shaderSha256 = '0'.repeat(64); },
    input => { input.report.source.pointSha256 = '0'.repeat(64); },
    input => { input.report.source.packetSha256 = '0'.repeat(64); },
    input => { input.report.source.geometryMethod = 'other'; },
    input => { input.report.source.extra = true; },
    input => { delete input.report.source; },
    input => { input.expected.shader += ' changed'; },
    input => { input.expected.fixture.canonicalSha256 = '0'.repeat(64); },
  ]) {
    const input = setup(); mutate(input);
    assert.throws(() => analyze(input), /provenance\/completion/);
  }
});

test('missing, extra and reordered cases are rejected', () => {
  for (const mutate of [
    cases => cases.pop(), cases => cases.push(structuredClone(cases[0])), cases => cases.reverse(),
  ]) {
    const input = setup(); mutate(input.report.cases);
    assert.throws(() => analyze(input), /provenance\/completion|rows\/omission/);
  }
});

test('both cases require exact row shape, name and full omitted-producer poison count', () => {
  for (const k of [0, 1]) for (const mutate of [
    row => { row.name = 'wrong'; },
    row => { row.omittedNonfinite--; }, row => { row.omittedNonfinite++; },
    row => { delete row.omittedNonfinite; },
    ...['values', 'parentValues'].flatMap(key => [
      row => { row[key].pop(); }, row => { row[key].push(0); }, row => { delete row[key]; },
    ]),
  ]) {
    const input = setup(); mutate(input.report.cases[k]);
    assert.throws(() => analyze(input), /rows\/omission/);
  }
});

test('all words must be finite in both modes, including the final row of either case', () => {
  for (const k of [0, 1]) for (const key of ['values', 'parentValues']) {
    for (const word of [0, 1, 2, 3, 4, 5, 6, 7]) for (const value of [NaN, Infinity, -Infinity, null, '0']) {
      const input = setup(); input.report.cases[k][key][(COUNT - 1) * 8 + word] = value;
      assert.throws(() => analyze(input), /rows\/omission/, `${k}/${key}/${word}/${value}`);
    }
  }
});

test('sparse GPU arrays reject holes in every word of either mode and case', () => {
  for (const k of [0, 1]) for (const key of ['values', 'parentValues']) {
    for (const row of [0, COUNT - 1]) for (let word = 0; word < 8; word++) {
      const input = setup(), values = input.report.cases[k][key];
      delete values[row * 8 + word];
      assert.equal(values.length, COUNT * 8);
      assert.throws(() => analyze(input), /rows\/omission/, `${k}/${key}/${row}/${word}`);
    }
    const input = setup();
    input.report.cases[k][key] = Object.assign({}, input.report.cases[k][key], { length: COUNT * 8 });
    assert.throws(() => analyze(input), /rows\/omission/);
  }
});

test('CPU references reject nonfinite, missing, sparse and non-array inputs in either case', () => {
  for (const k of [0, 1]) for (const row of [0, COUNT - 1]) {
    for (const value of [NaN, Infinity, -Infinity, undefined, null, '0']) {
      const input = setup(); input.expected.references[k][row] = value;
      assert.throws(() => analyze(input), /CPU reference shape\/finite/, `${k}/${row}/${value}`);
    }
    const input = setup(); delete input.expected.references[k][row];
    assert.equal(input.expected.references[k].length, COUNT);
    assert.throws(() => analyze(input), /CPU reference shape\/finite/, `sparse reference ${k}/${row}`);
  }
  for (const k of [0, 1]) for (const mutate of [
    references => { delete references[k]; },
    references => { references[k] = undefined; },
    references => { references[k].pop(); },
    references => { references[k].push(0); },
    references => { references[k] = Object.assign({}, references[k], { length: COUNT }); },
  ]) {
    const input = setup(); mutate(input.expected.references);
    assert.throws(() => analyze(input), /CPU reference shape\/finite/);
  }
});

test('producer index, marker, mode and completion are exact for every row in both modes', () => {
  for (const k of [0, 1]) for (const [mode, key] of [[0, 'values'], [1, 'parentValues']]) {
    for (let i = 0; i < COUNT; i++) for (const [word, value] of [
      [4, i + .5], [5, MARKER + 1], [6, 1 - mode], [7, 0],
    ]) {
      const input = setup(); input.report.cases[k][key][i * 8 + word] = value;
      assert.throws(() => analyze(input), /producer marker/, `${k}/${key}/${i}/${word}`);
    }
  }
});

test('canonical tolerance is inclusive at exactly .02m and symmetric in both cases', () => {
  for (const k of [0, 1]) for (const error of [-.020001, -.02, -.019999, .019999, .02, .020001]) {
    const input = setup(); input.report.cases[k].values[0] = error;
    const result = analyze(input), pass = Math.abs(error) <= .02;
    assert.equal(result.status, pass ? 'PASS' : 'REJECT');
    assert.equal(result.limitMeters, .02);
    assert.equal(result.cases[k].failures, pass ? 0 : 1);
    assert.equal(result.cases[k].maximumFieldDifferenceMeters, Math.abs(error));
    assert.equal(result.cases[1 - k].pass, true);
  }
});

test('a lone final canonical row outside .02m rejects either case without dilution', () => {
  for (const k of [0, 1]) {
    const input = setup(), at = (COUNT - 1) * 8;
    input.report.cases[k].values[at] = input.expected.references[k][COUNT - 1] + .03;
    const result = analyze(input);
    assert.equal(result.status, 'REJECT');
    assert.equal(result.cases[k].failures, 1);
    assert.ok(result.cases[k].maximumFieldDifferenceMeters > .029);
    assert.equal(result.cases[1 - k].pass, true);
  }
});

test('omitted-point control requires at least 32 discriminating failures in each case', () => {
  for (const k of [0, 1]) for (const count of [0, 31, 32, COUNT]) {
    const input = setup();
    for (let i = 0; i < COUNT; i++) {
      input.report.cases[k].parentValues[i * 8] = input.expected.references[k][i] + (i < count ? -.03 : 0);
    }
    const result = analyze(input);
    assert.equal(result.status, count >= 32 ? 'PASS' : 'REJECT');
    assert.equal(result.cases[k].omittedPointFailures, count);
    assert.equal(result.cases[k].failures, 0);
    assert.equal(result.cases[1 - k].pass, true);
  }
});

test('omitted-point difference at exactly .02m is not a discriminating failure', () => {
  for (const k of [0, 1]) for (const difference of [-.02, .02, -.020001, .020001]) {
    const input = setup();
    input.report.cases[k].parentValues[0] = difference;
    for (let i = 32; i < COUNT; i++) input.report.cases[k].parentValues[i * 8] = input.expected.references[k][i];
    const result = analyze(input), discriminates = Math.abs(difference) > .02;
    assert.equal(result.cases[k].omittedPointFailures, discriminates ? 32 : 31);
    assert.equal(result.status, discriminates ? 'PASS' : 'REJECT');
  }
});

test('fixture gate metadata cannot relax fixed canonical tolerance or omitted-point minimum', () => {
  for (const k of [0, 1]) for (const gate of ['canonical', 'omitted-point']) {
    const input = setup();
    input.expected.fixture.gates = { maximumFieldDifferenceMeters: 100, minimumOmittedPointFailures: 0 };
    refreshFixtureHash(input);
    if (gate === 'canonical') input.report.cases[k].values[0] = .03;
    else input.report.cases[k].parentValues = input.report.cases[k].values.map((v, i) => i % 8 === 6 ? 1 : v);
    const result = analyze(input);
    assert.equal(result.status, 'REJECT');
    assert.equal(result.limitMeters, .02);
    assert.equal(result.cases[k].pass, false);
  }
});
