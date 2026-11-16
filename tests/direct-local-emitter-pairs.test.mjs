import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {pairDirectLocalEmitters} from '../shaders/webgpu/direct-local-emitter-pairs.mjs';
const h = await loadRayTransport('direct');
const options = {functionRange:h.builder.functionRange,
  selectStageModuleSource:h.window.EngineWgslModuleSelector.selectStageModuleSource};
const params = {maxSpheres:32, worldGeometry:true, globalRelief:true, primaryWater:false,
  orbitalGeometry:false, lineLighting:true, cloudTransport:false};
const create = (extra = {}, queryDispatch = 'lanes') => h.window.EngineDirectShadowQueryBuilder
  .createShadowQueryDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray, {...params, ...extra}), {queryDispatch});
const graph = create();
const pairs = pairDirectLocalEmitters(graph, options);
const fn = (g, f, name = 'directMain') => options.functionRange(g.files[f], name).text;
const local = ['directShadowPrepare','directShadowBody','directShadowCharacter','directShadowBody','directShadowReduce'];
const freeze = x => {
  if (x && typeof x === 'object') { Object.freeze(x); Object.values(x).forEach(freeze); }
  return x;
};

test('E1 is identity, immutable input and unchanged 240B record ABI', () => {
  const one = freeze(create({lineLighting:false}));
  assert.equal(pairDirectLocalEmitters(one, options), one);
  const input = freeze(structuredClone(graph));
  const snapshot = JSON.stringify(input);
  const result = pairDirectLocalEmitters(input, options);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(result.manifest.layouts, structuredClone(graph.manifest.layouts));
  assert.equal(result.manifest.bytesPerRecord, 240);
  assert.equal(result.manifest.recordsPerPixel, 2);
  assert.equal(result.manifest.bytesPerPixel, 480);
  assert.equal(256 * 256 * result.manifest.bytesPerPixel / 1048576, 30);
});

test('five paired rounds, exact pipeline depth and no expanded E9 dependency', () => {
  assert.deepEqual(pairs.manifest.executionStageIds,
    ['directPrepare', ...Array.from({length:5}, () => local).flat(),
      'directLighting','directSolarVisibility','directSolarLighting','directCompose']);
  assert.deepEqual(pairs.manifest.stageCatalog.map(s => s.workgroupsZ), [2,2,10,10,2,1,1,1,1]);
  assert.equal(new Set(pairs.manifest.stageCatalog.map(s => s.id)).size, 9);
  for (const {width,height,bytes} of pairs.manifest.memoryExamples) assert.equal(bytes, width * height * 480);
  assert.equal(pairs.manifest.emitterBatch, undefined);
  assert.match(fn(pairs,'direct-prepare.wgsl'), /DirectCompactPixel\(color, 1.0, pairRecord,/);
});

test('capacity rejects partial pairs before multiplication; every lane has a unique owner', () => {
  for (const f of Object.keys(pairs.files)) {
    const main = fn(pairs, f);
    assert.match(main, /logicalRecord >= recordCapacity \/ 2u/);
    assert.ok(main.indexOf('recordCapacity / 2u') < main.indexOf('logicalRecord * 2u'));
  }
  for (const f of ['direct-shadow-body.wgsl','direct-shadow-character.wgsl']) {
    assert.match(fn(pairs,f), /pairRecord = gid.z \/ 5u/);
    assert.match(fn(pairs,f), /lane = gid.z % 5u/);
  }
  for (const capacity of [0,1,2,3,7,8,9,131072,0xffffffff]) {
    for (const p of [0,1,Math.floor(capacity / 2)-1,Math.floor(capacity / 2),0xffffffff]) {
      if (p >= 0 && p < Math.floor(capacity / 2)) assert.ok(p * 2 + 1 < capacity);
    }
  }
  const owners = new Set();
  for (let p=0; p<7; p++) for (let z=0; z<10; z++) {
    const address = `${p * 2 + Math.floor(z / 5)}:${z % 5}`;
    assert.ok(!owners.has(address)); owners.add(address);
  }
  assert.equal(owners.size, 70);
});

test('odd final inactive stages return before any write or stale sample read', () => {
  for (const f of ['direct-shadow-prepare.wgsl','direct-shadow-reduce.wgsl']) {
    const main = fn(pairs,f);
    const guard = main.indexOf('if (emitter >= 9u) { return; }');
    assert.ok(guard > 0);
    assert.doesNotMatch(main.slice(0,guard), /directStageRecords\[[^\]]+\](?:\.[\w]+|\[[^\]]+\])*\s*=/);
    assert.ok(guard < main.indexOf('preparedEmitter'));
    assert.doesNotMatch(main, /emitter >= 9u\) \{ directStageRecords/);
  }
  for (const f of ['direct-shadow-body.wgsl','direct-shadow-character.wgsl']) {
    const main = fn(pairs,f);
    const guard = main.indexOf('if (directStageRecords[recordIndex].emitter >= 9u) { return; }');
    assert.ok(guard > 0 && guard < main.indexOf('.preparedEmitter'));
    assert.ok(guard < main.indexOf('.samples['));
    assert.ok(guard < main.indexOf('sample.origin'));
  }
});

test('source-derived progression visits 0..8 exactly once and keeps inactive 9 unchanged', () => {
  const reduce = fn(pairs,'direct-shadow-reduce.wgsl');
  const step = Number(reduce.match(/\.emitter = emitter \+ (\d+)u;/)[1]);
  const limit = Number(reduce.match(/if \(emitter >= (\d+)u\) \{ return; \}/)[1]);
  const current = [0,1], visits = [], writes = new Set();
  for (let round=0; round<5; round++) for (let r=0; r<2; r++) {
    const e = current[r];
    if (e >= limit) continue;
    visits.push(e);
    assert.ok(!writes.has(e)); writes.add(e);
    current[r] += step;
  }
  assert.deepEqual(visits, [0,1,2,3,4,5,6,7,8]);
  assert.deepEqual(current, [10,9]);
  assert.equal(writes.size,9);
});

test('reducer publishes only disjoint scalar visibility and validates both final records', () => {
  const reduce = fn(pairs,'direct-shadow-reduce.wgsl');
  assert.equal((reduce.match(/directStageRecords\[baseRecord\]\.visibility\[emitter\] =/g)||[]).length,2);
  assert.doesNotMatch(reduce, /directStageRecords\[baseRecord\]\s*=/);
  assert.doesNotMatch(reduce, /let \w+ = directStageRecords\[(?:baseRecord|recordIndex)\];/);
  assert.doesNotMatch(reduce, /directStageRecords\[recordIndex\]\.visibility/);
  assert.match(reduce, /preparedEmitter != emitter \+ 1u/);
  assert.equal((reduce.match(/\.emitter = emitter \+ 2u;/g)||[]).length,2);
  const invalid = reduce.slice(reduce.indexOf('  if (directStageRecords[recordIndex].preparedEmitter'),
    reduce.indexOf('  if (count > 0u)'));
  assert.deepEqual(Array.from(invalid.matchAll(/(directStageRecords\[[^\]]+\](?:\.\w+|\[[^\]]+\])*) =/g), m => m[1]), [
    'directStageRecords[recordIndex].queryError',
    'directStageRecords[baseRecord].visibility[emitter]',
    'directStageRecords[recordIndex].emitter',
    'directStageRecords[recordIndex].preparedEmitter',
  ]);
  const main = fn(pairs,'direct-lighting.wgsl');
  assert.match(main, /expectedEmitter = select\(10u, 9u, r == 1u\)/);
  for (const check of ['emitter != expectedEmitter','preparedEmitter != 0u','queryError != 0u'])
    assert.ok(main.indexOf(check) < main.indexOf('shadeLocalInternal('));
  for (const name of ['headlampShadow','lineLightIrradiance','shadeLineLights','shadeLocalInternal'])
    assert.equal(fn(pairs,'direct-lighting.wgsl',name),fn(graph,'direct-lighting.wgsl',name));
});

test('retained math, roots and settings variants remain exact', () => {
  for (const [f, anchor] of [
    ['direct-shadow-prepare.wgsl','  let baseUv ='],
    ['direct-shadow-body.wgsl','  if (directStageRecords[recordIndex].preparedEmitter'],
    ['direct-shadow-character.wgsl','  if (directStageRecords[recordIndex].preparedEmitter'],
    ['direct-shadow-reduce.wgsl','  let count ='],
  ]) {
    const original = fn(graph,f);
    const transformed = fn(pairs,f)
      .replaceAll('directStageRecords[baseRecord].visibility[emitter]',
        'directStageRecords[recordIndex].visibility[emitter]')
      .replaceAll('.emitter = emitter + 2u;', '.emitter = emitter + 1u;');
    assert.equal(transformed.slice(transformed.indexOf(anchor)), original.slice(original.indexOf(anchor)), f);
  }
  for (const [f,source] of Object.entries(pairs.files)) {
    for (const match of source.matchAll(/fn\s+(\w+)\s*\(/g)) {
      if (match[1] !== 'directMain') assert.equal(fn(pairs,f,match[1]),fn(graph,f,match[1]));
    }
    if (/solar|compose/.test(f)) assert.match(fn(pairs,f), /recordIndex = baseRecord;/);
  }
  for (const settings of [{worldGeometry:false,globalRelief:false},{orbitalGeometry:true},
    {maxSpheres:8},{cloudTransport:true},{pruneStageFunctions:false},{proPrimarySkyMiss:true}])
    assert.equal(pairDirectLocalEmitters(create(settings),options).manifest.bytesPerPixel,480);
});

test('source drift, incompatible layouts, bad dispatch, schedules and repeats reject', () => {
  assert.throws(() => pairDirectLocalEmitters(graph));
  assert.throws(() => pairDirectLocalEmitters(pairs,options));
  assert.throws(() => pairDirectLocalEmitters(create({},'pixel'),options));
  for (const mutate of [g => { g.manifest.bytesPerPixel=464; },
    g => { g.manifest.primaryWater=true; },g => { g.manifest.apertureSampleABI={}; },
    g => { g.manifest.shadowQueries.emitters=8; },g => { g.manifest.executionStageIds.reverse(); },
    g => { g.manifest.stageCatalog[2].workgroupsZ=1; },
    g => { g.manifest.layouts.DirectCompactPixel.stride=256; },
    g => { g.files['direct-shadow-reduce.wgsl']=g.files['direct-shadow-reduce.wgsl'].replace('count > 5u','count > 4u'); },
    g => { g.files['direct-shadow-body.wgsl']=g.files['direct-shadow-body.wgsl'].replace('distance > 0.015','distance > 0.016'); },
    g => { g.files['direct-lighting.wgsl']=g.files['direct-lighting.wgsl'].replace('directShadowLight = u32(i);','directShadowLight = 0u;'); },
    g => { g.files['direct-prepare.wgsl']=g.files['direct-prepare.wgsl'].replace('gid.y * glassTile.extent.x + gid.x','gid.z'); }]) {
    const bad=structuredClone(graph); mutate(bad);
    assert.throws(() => pairDirectLocalEmitters(bad,options));
  }
});
