import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {batchDirectLocalEmitters} from '../shaders/webgpu/direct-local-emitter-batch.mjs';

const h = await loadRayTransport('direct');
const options = {functionRange:h.builder.functionRange,
  selectStageModuleSource:h.window.EngineWgslModuleSelector.selectStageModuleSource};
const params = {maxSpheres:32, worldGeometry:true, globalRelief:true, primaryWater:false,
  orbitalGeometry:false, lineLighting:true, cloudTransport:false};
const create = (extra = {}, dispatch = 'lanes') => h.window.EngineDirectShadowQueryBuilder
  .createShadowQueryDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray, {...params, ...extra}),
    {queryDispatch:dispatch});
const graph = create();
const batch = batchDirectLocalEmitters(graph, options);
const fn = (g, file, name = 'directMain') => options.functionRange(g.files[file], name).text;
const freeze = value => {
  if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); }
  return value;
};

test('E1 is the exact unchanged control; frozen E9 input remains untouched', () => {
  const one = freeze(create({lineLighting:false}));
  assert.equal(batchDirectLocalEmitters(one, options), one);
  const input = freeze(structuredClone(graph));
  const before = JSON.stringify(input);
  assert.equal(batchDirectLocalEmitters(input, options).manifest.bytesPerPixel, 2160);
  assert.equal(JSON.stringify(input), before);
});

test('E9 interchanges loops with five local stages once and unchanged record ABI', () => {
  const m = batch.manifest;
  assert.equal(m.bytesPerRecord, 240);
  assert.equal(m.recordsPerPixel, 9);
  assert.equal(m.bytesPerPixel, 2160);
  assert.deepEqual(m.layouts, structuredClone(graph.manifest.layouts));
  assert.deepEqual(m.executionStageIds, ['directPrepare', 'directShadowPrepare',
    'directShadowBody', 'directShadowCharacter', 'directShadowBody', 'directShadowReduce',
    'directLighting', 'directSolarVisibility', 'directSolarLighting', 'directCompose']);
  assert.deepEqual(Array.from(m.stageCatalog, s => s.workgroupsZ), [9,9,45,45,9,1,1,1,1]);
  assert.equal(new Set(m.stageCatalog.map(s => s.id)).size, 9);
  for (const example of m.memoryExamples) assert.equal(example.bytes, example.width * example.height * 2160);
});

test('every entry remaps logical records, rejects incomplete capacity, and owns unique lanes', () => {
  for (const file of Object.keys(batch.files)) {
    const main = fn(batch, file);
    assert.match(main, /logicalRecord >= recordCapacity \/ 9u/);
    assert.match(main, /baseRecord = logicalRecord \* 9u/);
    assert.ok(main.indexOf('recordCapacity / 9u') < main.indexOf('logicalRecord * 9u'));
  }
  for (const file of ['direct-shadow-body.wgsl','direct-shadow-character.wgsl']) {
    assert.match(fn(batch, file), /batchEmitter = gid.z \/ 5u/);
    assert.match(fn(batch, file), /lane = gid.z % 5u/);
  }
  assert.match(fn(batch, 'direct-prepare.wgsl'), /DirectCompactPixel\(color, 1.0, batchEmitter,/);
  const addresses = new Set();
  for (let p = 0; p < 7; p++) for (let z = 0; z < 45; z++) {
    const key = `${p * 9 + Math.floor(z / 5)}:${z % 5}`;
    assert.ok(!addresses.has(key)); addresses.add(key);
  }
  assert.equal(addresses.size, 7 * 9 * 5);
  for (const capacity of [0,1,8,9,17,18,63,64]) {
    for (let p = 0; p < 9; p++) if (p < Math.floor(capacity / 9)) assert.ok(p * 9 + 8 < capacity);
  }
});

test('all completion/error checks precede unchanged ordered lighting accumulation', () => {
  const main = fn(batch, 'direct-lighting.wgsl');
  assert.match(main, /for \(var e = 0u; e < 9u; e\+\+\)/);
  for (const check of ['emitter != e + 1u', 'preparedEmitter != 0u', 'queryError != 0u']) {
    assert.ok(main.indexOf(check) < main.indexOf('shadeLocalInternal('));
  }
  assert.match(fn(batch, 'direct-lighting.wgsl', 'lineLightIrradiance'),
    /directShadowRecord \+ directShadowLight \+ 1u\].visibility\[directShadowLight \+ 1u\]/);
  for (const name of ['shadeLocalInternal','headlampShadow','shadeLineLights']) {
    assert.equal(fn(batch, 'direct-lighting.wgsl', name), fn(graph, 'direct-lighting.wgsl', name));
  }
  for (const file of ['direct-solar-visibility.wgsl','direct-solar-lighting.wgsl','direct-compose.wgsl']) {
    assert.match(fn(batch, file), /recordIndex = baseRecord;/);
    assert.doesNotMatch(fn(batch, file), /batchEmitter/);
  }
});

test('producer settings branches, sample positions, reducer math and query roots stay exact', () => {
  for (const file of ['direct-shadow-prepare.wgsl','direct-shadow-body.wgsl',
    'direct-shadow-character.wgsl','direct-shadow-reduce.wgsl']) {
    const before = fn(graph, file).split('  if (recordIndex >= arrayLength(&directStageRecords)) { return; }')[1];
    const after = fn(batch, file).split('  if (recordIndex >= arrayLength(&directStageRecords)) { return; }')[1];
    assert.equal(after, before.replace('let lane = gid.z;', 'let lane = gid.z % 5u;'));
  }
  for (const [file, name] of [['direct-shadow-body.wgsl','intersectGravityBody'],
    ['direct-shadow-character.wgsl','characterShadowBlocked'],
    ['direct-shadow-prepare.wgsl','directShadowStore']]) assert.equal(fn(batch,file,name), fn(graph,file,name));
});

test('supported geometry/lighting settings retain strict entry contracts', () => {
  for (const settings of [{worldGeometry:false,globalRelief:false}, {orbitalGeometry:true},
    {maxSpheres:8}, {cloudTransport:true}, {pruneStageFunctions:false}, {proPrimarySkyMiss:true}]) {
    assert.equal(batchDirectLocalEmitters(create(settings), options).manifest.recordsPerPixel, 9);
  }
});

test('all retained functions outside remapped entries and line gather are byte-identical', () => {
  for (const [file, source] of Object.entries(batch.files)) {
    for (const match of source.matchAll(/fn\s+(\w+)\s*\(/g)) {
      if (match[1] === 'directMain' || (file === 'direct-lighting.wgsl' && match[1] === 'lineLightIrradiance')) continue;
      assert.equal(fn(batch, file, match[1]), fn(graph, file, match[1]), `${file}:${match[1]}`);
    }
  }
});

test('reject composed, pixel-dispatch, repeat, malformed ABI, schedule and source drift', () => {
  assert.throws(() => batchDirectLocalEmitters(graph));
  assert.throws(() => batchDirectLocalEmitters(batch, options));
  assert.throws(() => batchDirectLocalEmitters(create({}, 'pixel'), options));
  for (const change of [g => { g.manifest.bytesPerPixel = 464; },
    g => { g.manifest.primaryWater = true; }, g => { g.manifest.apertureSampleABI = {}; },
    g => { g.manifest.shadowQueries.emitters = 8; },
    g => { g.manifest.shadowQueries.emitters = '9'; },
    g => { g.manifest.layouts.DirectShadowSample.members[3].type = 'u32'; },
    g => { g.manifest.executionStageIds.reverse(); },
    g => { g.manifest.stageCatalog[2].workgroupsZ = 1; },
    g => { g.manifest.layouts.DirectCompactPixel.stride = 256; },
    g => { g.files['direct-lighting.wgsl'] = g.files['direct-lighting.wgsl'].replace('directShadowLight = u32(i);', 'directShadowLight = 0u;'); },
    g => { g.files['direct-prepare.wgsl'] = g.files['direct-prepare.wgsl'].replace('gid.y * glassTile.extent.x + gid.x', 'gid.y * glassTile.extent.x + gid.x + gid.z'); },
    g => { g.files['direct-shadow-body.wgsl'] = g.files['direct-shadow-body.wgsl'].replace('direction: vec3f, distance: f32', 'direction: vec3f, distance: u32'); },
    g => { g.files['direct-shadow-body.wgsl'] = g.files['direct-shadow-body.wgsl'].replace('distance > 0.015', 'distance > 0.016'); },
    g => { g.files['direct-lighting.wgsl'] += '\nfn unknownConsumer() { let x = directStageRecords[0]; }'; },
    g => { g.files['direct-shadow-reduce.wgsl'] = g.files['direct-shadow-reduce.wgsl'].replace('count > 5u', 'count > 4u'); }]) {
    const changed = structuredClone(graph); change(changed);
    assert.throws(() => batchDirectLocalEmitters(changed, options));
  }
});
