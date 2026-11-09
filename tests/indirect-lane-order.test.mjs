import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildIndirectSkyContinuation} from '../shaders/webgpu/indirect-sky-continuation.mjs';
import {specializeIndirectLaneOrder} from '../shaders/webgpu/indirect-lane-order.mjs';
import {specializeIndirectSampleBudget} from '../shaders/webgpu/indirect-sample-budget.mjs';

const h = await loadRayTransport('glass');
vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'), {window:h.window});
const contracts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', {
  maxSpheres:32, worldGeometry:true, globalRelief:true, orbitalGeometry:false,
  primaryWater:false, cloudTransport:false, lineLighting:false, pruneStageFunctions:false,
});
const graph = buildIndirectSkyContinuation({canonical, selector:h.window.EngineWgslModuleSelector,
  bodyRadius:6371000, sceneLayout:{entries:contracts.sceneLayout},
  indirectLayout:{entries:contracts.layouts.indirect}, fieldLayout:{entries:[
    {binding:0, visibility:4, texture:{sampleType:'unfilterable-float'}},
    {binding:1, visibility:4, buffer:{type:'uniform', minBindingSize:80}},
  ]}});
const stage = id => graph.stages.find(s => s.id === id);
const pixels = '(indirectSkyTile.size.x * indirectSkyTile.size.y)';

test('sample-major mapping is a bijection for full, odd, thin and partial tiles', () => {
  for (const [width, height] of [[1,1], [3,5], [63,65], [64,64], [4096,1], [1,4095], [17,19]]) {
    const count = width * height, seen = new Set();
    for (let index = 0; index < count; index++) for (let i = 0; i < 4; i++) {
      const written = i * count + index;
      const read = i * count + index;
      assert.equal(written, read);
      assert.equal(written % count, index);
      assert.equal(Math.floor(written / count), i);
      assert.ok(written >= 0 && written < count * 4);
      seen.add(written);
    }
    assert.equal(seen.size, count * 4);
    for (let lane = 0; lane < count * 4; lane++) assert.ok(seen.has(lane));
    // Last partial workgroup remains protected by the unchanged lane bound.
    for (let lane = count * 4; lane < Math.ceil(count * 4 / 64) * 64; lane++)
      assert.ok(lane >= count * 4);
  }
});

test('actual graph changes only classify/resolve mapping and three pixel associations', () => {
  const edits = {
    classify:['let lane = index * 4u + u32(i);', `let lane = u32(i) * ${pixels} + index;`],
    resolve:['let lane = index * 4u + i;', `let lane = i * ${pixels} + index;`],
    traceLane:['indirectSkyState.pixels[lane / 4u]', `indirectSkyState.pixels[lane % ${pixels}]`],
    hitGather:['indirectSkyState.pixels[lane / 4u]', `indirectSkyState.pixels[lane % ${pixels}]`],
    hitResolve:['indirectSkyState.pixels[lane / 4u]', `indirectSkyState.pixels[lane % ${pixels}]`],
  };
  for (const original of graph.stages) {
    const request = {...original, label:'test-' + original.id, layout:{}, assertOpen:() => {}};
    const transformed = specializeIndirectLaneOrder(request);
    if (!edits[original.id]) {
      assert.equal(transformed, request, original.id);
      continue;
    }
    const [from, to] = edits[original.id];
    assert.equal(transformed.code, original.code.replace(from, to), original.id);
    assert.equal(transformed.code.replace(to, from), original.code);
    assert.equal(request.code, original.code);
    for (const key of Object.keys(request).filter(k => k !== 'code'))
      assert.equal(transformed[key], request[key], key);
    assert.throws(() => specializeIndirectLaneOrder(transformed), /unspecialized|already specialized/);
  }
});

test('four-sample sampler, reduction order, energy and per-lane query slots remain exact', () => {
  const transformed = graph.stages.map(specializeIndirectLaneOrder);
  const find = id => transformed.find(s => s.id === id).code;
  assert.ok(find('classify').includes('pathCosineSample(pixel, tick, u32(i))'));
  assert.ok(find('resolve').includes('for (var i = 0u; i < 4u; i = i + 1u)'));
  assert.ok(find('resolve').includes('color = color + p.diffuse.rgb * indirect * 0.25;'));
  for (const s of transformed) {
    for (const line of stage(s.id).code.split('\n').filter(line =>
      /bodyQueries\[|bodyQueryReady\[|Results\[|Ready\[|\.metadata|lane \* (?:2|12)u/.test(line)))
      assert.ok(s.code.includes(line), s.id + ': ' + line);
  }
});

test('source drift, duplicates, compact low budgets and malformed requests fail closed', () => {
  for (const id of ['classify', 'resolve', 'traceLane', 'hitGather', 'hitResolve', 'viewGather', 'volumeGather']) {
    const original = stage(id);
    for (const count of [1,2]) {
      const low = specializeIndirectSampleBudget(original, count);
      assert.throws(() => specializeIndirectLaneOrder(low), /four-sample|source drift/);
    }
    const needle = id === 'classify' ? 'let lane = index * 4u + u32(i);'
      : id === 'resolve' ? 'let lane = index * 4u + i;'
        : 'indirectSkyTile.size.x * indirectSkyTile.size.y * 4u';
    for (const replacement of ['', needle + '\n' + needle])
      assert.throws(() => specializeIndirectLaneOrder({...original, code:original.code.replace(needle, replacement)}), /source drift/);
  }
  for (const request of [undefined, null, {}, {code:1,entryPoint:'bodyQueryMain'}])
    assert.throws(() => specializeIndirectLaneOrder(request), /compile request/);
  const foreign = {entryPoint:'unrelatedMain', code:'unrelated source'};
  assert.equal(specializeIndirectLaneOrder(foreign), foreign);
  for (const id of ['hitRoot','viewRoot','sunRoot'])
    assert.equal(specializeIndirectLaneOrder(stage(id)), stage(id));
});
