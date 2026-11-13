import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRocketEvidence } from './helpers/rocket-evidence-cas.mjs';
import { actorPlateauRootsFixture } from '../tools/actor-plateau-roots.mjs';
import { appendParentLocalHitControls as append } from '../tools/parent-local-hit-controls.mjs';

const e = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/', import.meta.url), []);
const read = n => e.blob(e.archive.cases.attribution.files['probe/' + n]);
const uniforms = read('query-uniforms-sun-0-horizon.bin'), field = read('global-relief.bin');
const fixture = actorPlateauRootsFixture(uniforms, read('query-samples-sun-0-horizon.bin'), field);

test('deterministic six constructed controls preserve original cases/bytes and do not mutate inputs', () => {
  const before = structuredClone(fixture.cases), prefix = Buffer.from(fixture.input);
  const result = append(fixture, uniforms, field);
  assert.deepEqual(result, append(fixture, uniforms, field));
  assert.equal(result.cases.length, 279); assert.equal(result.input.length, 279 * 48);
  assert.equal(result.controlConstructionVersion, 'slanted-local-height-v2');
  assert.ok(result.input.subarray(0, prefix.length).equals(prefix));
  assert.deepEqual(result.cases.slice(0, 273), before);
  assert.deepEqual(fixture.cases, before); assert.ok(fixture.input.equals(prefix));
  const roles = result.cases.slice(273).map(c => c.controlRole);
  assert.deepEqual(roles, ['fine-interior', 'fine-interior', 'fine-blend', 'fine-blend', 'point-support-entry', 'point-support-entry']);
  assert.equal(new Set(result.cases.map(c => c.recordIndex)).size, 279);
  result.cases[0].origin[0] = 0;
  assert.deepEqual(fixture.cases, before);
});

test('packed controls have finite F32 vectors and bounded domains, independent synthetic identities and explicit limitations', () => {
  const result = append(fixture, uniforms, field);
  result.cases.slice(273).forEach((c, i) => {
    assert.equal(c.captured, false); assert.equal(c.constructedControl, true);
    assert.equal(c.construction.gpuBracketRequired, true); assert.equal(c.construction.endpointSignsCertified, false);
    assert.equal(c.construction.version, result.controlConstructionVersion);
    assert.match(c.name, /^constructed-v2-/);
    assert.ok(c.construction.inwardComponent > 0);
    assert.ok(c.minT > 0 && c.maxT > c.minT && c.maxT <= 1e7);
    assert.ok([...c.origin, ...c.direction].every(v => Number.isFinite(v) && Math.fround(v) === v));
    const at = (273 + i) * 48;
    assert.deepEqual(Array.from({ length: 8 }, (_, k) => result.input.readFloatLE(at + k * 4)),
      [...c.origin, c.minT, ...c.direction, c.maxT]);
    assert.deepEqual(Array.from({ length: 4 }, (_, k) => result.input.readUInt32LE(at + 32 + k * 4)),
      [c.recordIndex, ...c.pixel, c.ordinal]);
    if (c.controlRole === 'point-support-entry') {
      const { intendedStartGrid: start, intendedEndGrid: end } = c.construction;
      assert.ok(start[0] < 0 || start[0] > 512); assert.ok(end[0] > 32 && end[0] < 480);
      assert.notDeepEqual(start, end);
      assert.equal(c.construction.heightHintCertified, false);
      assert.equal(c.construction.heightHintMargin, 20);
      assert.ok(Math.abs(c.construction.startHeightHint) <= 12000 && Math.abs(c.construction.endHeightHint) <= 12000);
      assert.equal(c.construction.highAltitude, Math.max(c.construction.startHeightHint, c.construction.endHeightHint) + 20);
      assert.equal(c.construction.lowAltitude, Math.min(c.construction.startHeightHint, c.construction.endHeightHint) - 20);
      assert.ok(c.construction.inwardComponent < .5, 'Actual entry controls exercise a shallow slanted path');
    } else {
      assert.ok(Math.abs(c.construction.endNorthDegrees - c.construction.northDegrees - .03) < 1e-12);
      assert.ok(c.construction.inwardComponent < .999, 'Fine controls are not pure radial rays');
    }
  });
});

test('reject changed pins, captured prefix/case mismatch and repeated appending', () => {
  for (const [which, original] of [['uniform', uniforms], ['field', field]]) {
    const bad = Buffer.from(original); bad[0] ^= 1;
    assert.throws(() => append(fixture, which === 'uniform' ? bad : uniforms, which === 'field' ? bad : field), /pin/);
  }
  const bad = { ...fixture, input: Buffer.from(fixture.input) }; bad.input[0] ^= 1;
  assert.throws(() => append(bad, uniforms, field), /prefix pin/);
  const altered = { ...fixture, cases: structuredClone(fixture.cases) }; altered.cases[0].maxT = 1;
  assert.throws(() => append(altered, uniforms, field));
  assert.throws(() => append(append(fixture, uniforms, field), uniforms, field));
  assert.throws(() => append({ input: Buffer.alloc(0), cases: [] }, uniforms, field));
});
