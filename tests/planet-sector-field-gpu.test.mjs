import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyPlanetSectorFieldReport, installCurrentReliefModule } from '../tools/planet-sector-field-gpu-fixture.mjs';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

function fixture() {
  const reference = { count: 3, capturedRows: 1, geographicRows: 1, sectors: 6, nodes: 7 };
  const view = new DataView(new ArrayBuffer(4)), word = value => { view.setFloat32(0, value, true); return view.getUint32(0, true); };
  const words = [];
  for (const [i, weight] of [1, .5, 0].entries()) {
    words.push(...[20, .01, 340, weight, 1, 2, 0, 7, 0, 1, 0, 341].map(word), i, 0, 0, 0x53464331);
  }
  return { reference, report: { status: 'PASS', errors: [], completionRecords: 3, words }, word };
}
test('field report requires executed markers, canonical roots, actual candidates and blend coverage', () => {
  const { reference, report, word } = fixture();
  const result = verifyPlanetSectorFieldReport(report, reference);
  assert.equal(result.status, 'PASS'); assert.equal(result.roots, 3); assert.equal(result.pointBlendRows, 1);
  for (const [offset, value, error] of [[4, word(0), /excluded/], [6, word(1), /excluded/], [0, word(-1), /no root/],
    [15, 0, /completion/], [3, word(.5), /coverage/], [0, -1, /shape/]]) {
    const broken = structuredClone(report); broken.words[offset] = value;
    assert.throws(() => verifyPlanetSectorFieldReport(broken, reference), error);
  }
});
test('canonical residual failure stays FAIL even when every candidate contains its root', () => {
  const { reference, report, word } = fixture(); report.words[17] = word(1.4521484375);
  const result = verifyPlanetSectorFieldReport(report, reference);
  assert.equal(result.status, 'FAIL'); assert.equal(result.candidateContainment, 'PASS');
  assert.equal(result.canonicalResidual, 'FAIL'); assert.equal(result.residualFailures, 1);
  assert.equal(result.maximumResidualMeters, 1.4521484375);
  assert.equal(result.firstResidualFailures[0].kind, 'geographic');
});

test('current module replaces historical types/constants and installs absent new helpers', async () => {
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const old = 'struct PointHeightFrame { value: f32 }\nconst LIMIT: u32 = 1u;\nfn field() -> f32 { return 1.0; }\nfn unrelated() -> f32 { return 7.0; }';
  const current = 'struct PointHeightFrame { value: vec4f }\nconst LIMIT: u32 = 2u;\nfn helper() -> f32 { return 2.0; }\nfn field() -> f32 { return helper(); }';
  const result = installCurrentReliefModule(old, current, context.window.EngineWgslModuleSelector.functionRange);
  assert.ok(result.source.endsWith(current)); assert.ok(!result.source.includes('value: f32'));
  assert.ok(!result.source.includes('LIMIT: u32 = 1u')); assert.ok(result.source.includes('fn unrelated()'));
  assert.equal([...result.source.matchAll(/fn field\(/g)].length, 1);
  assert.deepEqual(result.replaced, ['field']);
});
