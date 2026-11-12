import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildAtmosphereRequestGather as build} from '../tools/helpers/atmosphere-request-gather.mjs';

const evidence = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/', import.meta.url), []);
const source = evidence.blob(evidence.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const window = {};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), {window});
const selector = window.EngineWgslModuleSelector;

test('gather removes byte-exactly and retains original visibility evaluation', () => {
  const result = build(source, {selector});
  assert.equal(result.source.replace(/\/\* QA_REQUEST_GATHER_BEGIN \*\/[\s\S]*?\/\* QA_REQUEST_GATHER_END \*\//g, ''), source);
  assert.equal(result.recordBytes, 64);
  assert.equal(result.controlBytes, 16);
  const segment = selector.functionRange(result.source, 'integrateAtmosphereSegmentBounded').text;
  assert.match(segment, /if \(!visible\) \{\s*let sunUp/);
  assert.ok(segment.indexOf('qaRequestGatherPublish(') < segment.indexOf('visible = !(intersectGravityBody('));
  const main = selector.functionRange(result.source, 'atmosphereMain').text;
  assert.ok(main.indexOf('{ return; }') < main.indexOf('qaRequestGatherPixel ='));
});

test('bounded reservation accounts overflow before storage and preserves request coordinates', () => {
  const output = build(source, {selector}).source;
  assert.equal((output.match(/@group\(2\)/g)||[]).length,1);
  assert.match(output,/epoch: u32, reserved: u32, records: array<QaRequestGatherRecord>/);
  assert.ok(output.includes('qaRequestGatherNext = 0u;'));
  assert.ok(output.indexOf('qaRequestGatherNext += 1u;')<output.indexOf('let slot = atomicAdd'));
  assert.match(output,/vec4u\(ordinal, qaRequestGatherControl.epoch, 0u, 0u\)/);
  const publish = selector.functionRange(output, 'qaRequestGatherPublish').text;
  assert.ok(publish.indexOf('slot >= arrayLength') < publish.indexOf('qaRequestGatherControl.records[slot] ='));
  assert.match(publish, /atomicAdd\(&qaRequestGatherControl\.overflow, 1u\);\s*return;/);
  assert.match(publish, /vec4u\(qaRequestGatherPixel, sample, 0x41514752u\)/);
  assert.throws(() => build(source + '\n', {selector}), /source drift/);
  assert.throws(() => build(output, {selector}), /source drift/);
});

test('tiled mode uses one dynamic rectangle header without modifying scalar transport',()=>{
  const output=build(source,{selector,tiled:true});
  assert.equal(output.controlBytes,32);
  assert.equal(output.source.replace(/\/\* QA_REQUEST_GATHER_BEGIN \*\/[\s\S]*?\/\* QA_REQUEST_GATHER_END \*\//g,''),source);
  const main=selector.functionRange(output.source,'atmosphereMain').text;
  assert.ok(main.indexOf('gid.x >= qaRequestGatherControl.tile.z')<main.indexOf('let pixel ='));
  assert.match(main,/proPixelCoord\(gid[\s\S]*vec3u\(qaRequestGatherControl.tile.xy, 0u\)/);
  assert.throws(()=>build(source,{selector,tiled:1}),/Boolean/);
});

test('optional original result logger wraps only retained call and strips byte-exactly',()=>{
  const output=build(source,{selector,tiled:true,captureResult:true});
  assert.equal(output.source.replace(/\/\* QA_REQUEST_GATHER_BEGIN \*\/[\s\S]*?\/\* QA_REQUEST_GATHER_END \*\//g,''),source);
  assert.ok(output.source.includes('qaRequestGatherOriginal(/* QA_REQUEST_GATHER_END */intersectGravityBody('));
  const logger=selector.functionRange(output.source,'qaRequestGatherOriginal').text;
  assert.match(logger,/if \(qaRequestGatherActive\)/);assert.match(logger,/return value;/);
});
