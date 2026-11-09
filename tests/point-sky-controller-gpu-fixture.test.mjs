import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPointSkyControllerProgram, summarizePointSkyController } from '../tools/point-sky-controller-gpu.mjs';
import {packControlledSceneGeometry} from '../tools/helpers/controlled-scene-buffers.mjs';

test('controlled geometry reserves the full static sphere ABI even with few live objects',()=>{
  const {spheres,boxes}=packControlledSceneGeometry({spheres:[],boxes:[]});
  assert.equal(spheres.byteLength,32*64);assert.equal(boxes.byteLength,32*96);
  assert.ok(spheres.every(v=>v===0));
  assert.throws(()=>packControlledSceneGeometry({spheres:Array(33),boxes:[]}),/capacity/);
});

test('controlled full consumer uses the actual Pro scene/indirect resource contracts', async () => {
  const program = await buildPointSkyControllerProgram();
  assert.equal(program.contracts.sceneLayout.length, 19);
  assert.deepEqual(Array.from(program.contracts.bindings.indirect), [0, 1, 2, 3, 8, 9]);
  assert.match(program.canonical, /fn indirectMain/);
  assert.match(program.canonical, /fn pathIndirect/);
  assert.match(program.canonical, /fn integrateAtmosphereSegmentAt/);
});

test('accuracy, real table coverage and live transport are separate mandatory gates', () => {
  const records = Array.from({ length: 3 }, () => ({ lookup: [1, 1, 1, 7.25], exact: [1, 1, 1, 7.25],
    energy: 3, delta: 0, relativeL1: 0 }));
  const coverage = { lookup: [NaN, NaN, NaN, 7.25], exact: [1, 1, 1, 7.25] };
  assert.equal(summarizePointSkyController(records, coverage).acceptancePassed, true);
  const wrong = structuredClone(records); wrong[0].delta = .3; wrong[0].relativeL1 = .1;
  assert.equal(summarizePointSkyController(wrong, coverage).acceptancePassed, false);
  const dark = records.map(() => ({ lookup: [0, 0, 0, 7.25], exact: [0, 0, 0, 7.25], energy: 0, delta: 0, relativeL1: null }));
  assert.equal(summarizePointSkyController(dark, { ...coverage, exact: [0, 0, 0, 7.25] }).acceptancePassed, false);
  assert.equal(summarizePointSkyController(records, { lookup: [1, 1, 1, 7.25], exact: coverage.exact }).acceptancePassed, false);
  assert.equal(summarizePointSkyController(records, { ...coverage, lookup: [NaN, NaN, NaN, NaN] }).acceptancePassed, false,
    'Missing consumer writes are not table-consumption evidence');
});
