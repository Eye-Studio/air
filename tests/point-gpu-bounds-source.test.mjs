import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {pointGpuBoundsFixture} from '../tools/point-gpu-bounds-fixture.mjs';
import {pointGpuBoundsShader} from '../tools/point-gpu-bounds-gpu.mjs';
import {pointCoordinateBoundsWgsl} from '../shaders/webgpu/point-coordinate-bounds.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/point-coordinate-envelope-20261111/',import.meta.url),[]);
const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const original=JSON.parse(e.blob(e.archive.cases.point.files['probe/contexts.json']));
const canonical=p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');

test('GPU enclosure fixtures retain all captured F32 frame/ray values and outward time intervals',()=>{
  const fixture=pointGpuBoundsFixture(original),f=new Float32Array(fixture.input.buffer.slice(fixture.input.byteOffset,fixture.input.byteOffset+fixture.input.length));
  assert.equal(fixture.rows.length,2186);assert.equal(fixture.input.length,2186*192);
  fixture.rows.forEach((c,i)=>{
    assert.deepEqual([...f.slice(i*48,i*48+32)],original[i].frame);
    assert.deepEqual([...f.slice(i*48+32,i*48+35)],original[i].origin);
    assert.deepEqual([...f.slice(i*48+36,i*48+39)],original[i].direction);
    assert.ok(c.time.min<=c.t0&&c.t1<=c.time.max);
    assert.deepEqual([...f.slice(i*48+40,i*48+45)],c.samples);
  });
});

test('actual source computes bounds on GPU and separately evaluates five ordinary coordinate samples',()=>{
  const shader=pointGpuBoundsShader(canonical,selector,2186),window={};vm.runInNewContext(selector,{window});
  const range=window.EngineWgslModuleSelector.functionRange;
  assert.ok(range(shader,'airPointCoordinateBounds'));assert.ok(range(shader,'airIvDiv'));assert.ok(range(shader,'pointHeightCoordinate'));
  assert.equal(range(shader,'pointHeightCoordinate').text.replaceAll('pointHeightAngleFinite(','atan2('),range(canonical,'pointHeightCoordinate').text);
  assert.match(shader,/let b=airPointCoordinateBounds\(c.frame,c.ro.xyz,c.rd.xyz,c.times1.yz\)/);
  assert.match(shader,/pointHeightCoordinate\(c.frame,c.ro.xyz\+c.rd.xyz\*times\[k\]\)/);
  assert.ok(!pointCoordinateBoundsWgsl.includes('@group'));assert.ok(!pointCoordinateBoundsWgsl.includes('heightEnvelopeRect'));
});
