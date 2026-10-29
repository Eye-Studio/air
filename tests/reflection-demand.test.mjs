import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const window = {};
new Function('window', read('engine/render/reflection-demand.js'))(window);
const { needsIndirect, needsSpecular, foldColorPasses } = window.EngineReflectionDemand;

test('specular demand bypasses only explicitly disabled dry non-GI frames', () => {
  for (const value of [undefined, NaN, 'NaN', Infinity, 0.5, 0.5000001, 1]) {
    assert.equal(needsSpecular({enableReflections:value},{primaryWater:false}),true);
  }
  for (const value of [0, -1, false, 0.49999997]) {
    const frame={enableReflections:value};
    assert.equal(needsSpecular(frame,{primaryWater:false}),false);
    assert.equal(needsSpecular(frame),true);
    for (const option of ['forceGlossy','forceIndirect']) assert.equal(needsSpecular(frame,{primaryWater:false,[option]:true}),true);
    assert.equal(needsSpecular({...frame,renderSolverMode:1,lineLightCount:0},{primaryWater:false}),true);
  }
  for(const key of ['primaryWater','forceGlossy','forceIndirect']) assert.throws(()=>needsSpecular({}, {[key]:null}),TypeError);
  const packedHalf=new Float32Array([0.4999999999])[0];
  assert.equal(packedHalf,.5);assert.equal(needsSpecular({enableReflections:.4999999999},{primaryWater:false}),true);
});

test('indirect demand matches packed shader policy, retaining undefined conversion domains', () => {
  assert.match(read('shaders/webgpu/ray-indirect-entry.js'), /uRenderSolverMode\(\) > 0\.5 && hit\.t < 80\.0 && lineLightCount\(\) < 1/);
  assert.match(read('shaders/webgpu/ray-header.js'), /i32\(u\.characterParams\.z \+ 0\.5\)/);
  assert.match(read('rhi/webgpu-uniforms.js'), /uniformData\[63\] = frame\.renderSolverMode \|\| 0/);
  assert.match(read('rhi/webgpu-uniforms.js'), /uniformData\[90\] = frame\.lineLightCount \|\| 0/);
  for (const mode of [undefined, null, 0, NaN, 'NaN', 0.5, 0.5000000001, 0.5000001, 1, Infinity]) {
    for (const lightCount of [undefined, null, NaN, 'NaN', 0, 0.49999998, 0.4999999999, 0.5, 1, -1.6, Infinity, -Infinity, 2147483647]) {
      const packed = new Float32Array([mode || 0, lightCount || 0]);
      const sum = new Float32Array([packed[1] + 0.5])[0];
      const count = Math.trunc(sum);
      const unknown = !Number.isFinite(count) || count < -2147483648 || count > 2147483647;
      assert.equal(needsIndirect({ renderSolverMode: mode, lineLightCount: lightCount }), packed[0] > 0.5 && (unknown || count < 1));
    }
  }
});

test('color plan preserves ownership in all four optional modes', () => {
  const input = Object.freeze(['glass', 'specular', 'glossy', 'indirect', 'atmosphere']);
  assert.deepEqual(foldColorPasses(input), [...input]);
  assert.deepEqual(foldColorPasses(input, {skipGlossy:true}), ['glass','specular','glossyCopy','indirect','atmosphere']);
  assert.deepEqual(foldColorPasses(input, {skipIndirect:true}), ['glass','specular','glossy','indirectCopy','atmosphere']);
  assert.deepEqual(foldColorPasses(input, {skipGlossy:true,skipIndirect:true}), ['glass','specular','atmosphere']);
  assert.deepEqual(foldColorPasses(['glossy','unknown','indirect'], {skipGlossy:true,skipIndirect:true}), ['glossyCopy','unknown','indirectCopy']);
  assert.deepEqual(input, ['glass','specular','glossy','indirect','atmosphere']);
  for (const options of [{skipGlossy:1},{skipIndirect:null}]) assert.throws(()=>foldColorPasses(input,options),TypeError);
  assert.throws(()=>foldColorPasses(['glossy',1]),TypeError);
});
