import test from 'node:test';
import assert from 'node:assert/strict';
import {realSourceSession} from './helpers/pro-real-source-session.mjs';

// Execute generated control flow, not a handwritten copy of the state machine.
// Scalar coordinates and deterministic geometry stubs test data dependencies,
// not WGSL numerics, compiler load lowering, GPU execution, or timing.
function executable(source, args = []) {
  const body = source.slice(source.indexOf('{') + 1, source.lastIndexOf('}'));
  const js = body.replace(/array<f32,\s*\d+>\(([^)]*)\)/g, '[$1]')
    .replace(/\bd\.x\b/g, '1').replace(/\bd\.y\b/g, '0')
    .replace(/\b(?:let|var)\b/g, 'let').replace(/\b(\d+)u\b/g, '$1');
  return new Function('env', ...args, `with (env) { ${js} }`);
}

async function fixture(lineLighting, queryDispatch = 'lanes') {
  const session = await realSourceSession();
  const builder = session.window.EngineDirectShadowQueryBuilder;
  const build = builder.createShadowQueryDirectTransport;
  builder.createShadowQueryDirectTransport = (graph, options) => build(graph, {...options, queryDispatch});
  const sources = new Map();
  const createModule = session.device.createShaderModule;
  session.device.createShaderModule = descriptor => {
    const module = createModule(descriptor);
    sources.set(module, descriptor.code);
    return module;
  };
  const captures = [];
  session.window.EngineWebGPUGlassTransport = {createWebGPUTransport(options) {
    captures.push(options); return {};
  }};
  const api = await session.create({localShadowQueries: true, lineLighting});
  api.createDirectTransportResources(257, 129);
  const range = session.window.EngineWgslModuleSelector.functionRange;
  const code = id => sources.get(api.pipelines[id].descriptor.compute.module);
  const main = id => range(code(id), 'directMain').text;
  const tail = id => {
    const source = main(id);
    const start = source.indexOf('  let emitter =') >= 0 ? source.indexOf('  let emitter =')
      : source.indexOf('  let lane =') >= 0 ? source.indexOf('  let lane =')
        : source.indexOf('  if (directStageRecords[recordIndex].preparedEmitter !=');
    assert.ok(start >= 0, 'generated query tail boundary');
    return 'fn tail() {' + source.slice(start);
  };
  const prepare = main('directPrepare');
  const producer = main('directShadowPrepare');
  const strippedProducer = producer.slice(0, producer.indexOf('  let baseUv ='))
    + producer.slice(producer.indexOf('  if (hit.t <'));
  return {session, api, range, code, main, prepare, producer,
    policy: captures[0],
    initialize: executable('fn init() {' + prepare.slice(prepare.indexOf('  directStageRecords[recordIndex].color ='))),
    produce: executable('fn produce() {' + strippedProducer.slice(strippedProducer.indexOf('  let emitter ='))),
    body: executable(tail('directShadowBody')),
    character: executable(tail('directShadowCharacter')),
    reduce: executable(tail('directShadowReduce')),
    store: executable(range(code('directShadowPrepare'), 'directShadowStore').text,
      ['index', 'lane', 'pos', 'normal', 'lightPos', 'kind'])};
}

function poisonRecord() {
  return {color: NaN, solarVisibility: NaN, emitter: 0xdeadbeef,
    preparedEmitter: 0xdeadbeef, queryError: 0xdeadbeef, factor: NaN,
    sampleCount: 0xdeadbeef, visibility: Array(9).fill(NaN),
    samples: Array.from({length: 5}, () => ({origin: NaN, direction: NaN,
      distance: NaN, state: 0xdeadbeef}))};
}

function environment(f, record, {mode = 0, lineCount = 0, headlampIntensity = 25,
  blocked = false, near = false, primitive = false, analytic = 1} = {}) {
  const finite = (...values) => {assert.ok(values.every(Number.isFinite), 'poison reached geometry');};
  const env = {directStageRecords: [record], recordIndex: 0, gid: {z: 0}, color: 0,
    hit: {t: 1, isRing: 0, emission: 0, normal: 1}, camPos: 0, rd: 0,
    u: {playerLightPosIntensity: {w: headlampIntensity, xyz: 2},
      flags0: {y: 1, z: mode}},
    lineLights: Array.from({length: 8}, () => ({p0Radius: {xyz: near ? -0.01 : 1, w: .01},
      p1Emission: {xyz: near ? .19 : 3}})),
    directShadowEmitterCount: () => lineCount === 0 && !(headlampIntensity > .001) ? 0 : 1 + lineCount,
    lineLightCount: () => lineCount, length: Math.abs, max: Math.max, min: Math.min,
    sqrt: Math.sqrt, normalize: () => 1, dot: (a, b) => a * b,
    clamp: (x, a, b) => Math.max(a, Math.min(b, x)), f32: Number, i32: Math.trunc, u32: Math.trunc,
    select: (a, b, condition) => condition ? b : a,
    headlampSpotFactor: () => 1, uHeadlampRadius: () => .01,
    diskBasis: () => [1, 0], diskSample: () => ({x: 1, y: 0}),
    shadowRayOrigin: pos => pos,
    closestPointOnLineSegment: () => 1,
    headlampSphereVisibilityAnalytic: () => analytic,
    headlampBoxVisibilityAnalytic: () => 1,
    sphereLineLightVisibilityAnalytic: () => analytic,
    boxLineLightVisibilityAnalytic: () => 1,
    DirectShadowSample: (origin, state, direction, distance) => ({origin, state, direction, distance}),
    directShadowPrimitiveBlocked: (...args) => {finite(...args); return primitive;},
    intersectGravityBody: (...args) => {finite(...args); return blocked ? .1 : -1;},
    characterShadowBlocked: (...args) => {finite(...args); return blocked;}};
  env.directShadowStore = (...args) => f.store(env, ...args);
  // executable() maps the disk's x/y to a finite unit offset, not real optics.
  env.diskSample = () => 1;
  return env;
}

for (const lineLighting of [false, true]) test(`generated write/read boundaries, lines=${lineLighting}`, async () => {
  const f = await fixture(lineLighting);
  try {
    assert.doesNotMatch(f.prepare, /= DirectCompactPixel\(/);
    for (const member of ['color', 'solarVisibility', 'emitter', 'queryError', 'preparedEmitter'])
      assert.match(f.prepare, new RegExp(`directStageRecords\\[recordIndex\\]\\.${member} =`));
    assert.doesNotMatch(f.producer, /samples\[i\] = DirectShadowSample\(\)/);
    for (const id of ['directPrepare', 'directShadowPrepare', 'directShadowBody',
      'directShadowCharacter', 'directShadowReduce', 'directLighting',
      'directSolarVisibility', 'directSolarLighting', 'directCompose']) {
      const source = f.main(id);
      assert.match(source, /let pixel = glassTilePixel\(gid\)/);
      assert.match(source, /let recordIndex = glassTileRecordIndex\(gid\)/);
      assert.ok(source.indexOf('recordIndex >= arrayLength(&directStageRecords)')
        < source.indexOf('directStageRecords[recordIndex]'));
    }
    assert.ok(f.producer.indexOf('.sampleCount = 0u') < f.producer.indexOf('if (hit.t <'));
    for (const id of ['directShadowBody', 'directShadowCharacter']) {
      const source = f.main(id);
      assert.ok(source.indexOf('.preparedEmitter !=') < source.indexOf('.sampleCount'));
      assert.ok(source.indexOf('lane >=') < source.indexOf('let sample ='));
      assert.ok(source.indexOf('if (sample.state !=') < source.indexOf('sample.origin'));
    }
    const lighting = f.main('directLighting');
    assert.ok(lighting.indexOf('.queryError != 0u') < lighting.indexOf('shadeLocalInternal('));
    const local = f.range(f.code('directLighting'), 'shadeLocalInternal').text;
    assert.match(local, /if \(u.playerLightPosIntensity.w > 0.001\)/);
    assert.match(local, /allowPlayerShadows > 0.5 && pDiff > 0.0001 && spot > 0.0/);
    assert.match(f.range(f.code('directLighting'), 'headlampShadow').text, /visibility\[0\]/);
    if (lineLighting) {
      const line = f.range(f.code('directLighting'), 'lineLightIrradiance').text;
      for (const guard of ['segLen < 0.0001', 'dist < 0.04', 'ndotl <= 0.0'])
        assert.ok(line.indexOf(guard) < line.indexOf('.visibility['));
      assert.match(local, /if \(lineLightCount\(\) > 0\)/);
      assert.match(f.range(f.code('directLighting'), 'shadeLineLights').text, /i < lineLightCount\(\)/);
    }
    const solar = f.main('directSolarLighting');
    assert.match(solar, /let prior = directStageRecords\[recordIndex\]/);
    assert.match(solar, /prior.color, prior.solarVisibility/);
  } finally {await f.api.stopCompilation();}
});

for (const queryDispatch of ['lanes', 'pixel']) test(`poisoned reused tile/stereo records: all counts and states (${queryDispatch})`, async () => {
  const f = await fixture(true, queryDispatch);
  try {
    const record = poisonRecord(), counts = new Set();
    for (const eye of [0, 1]) for (const lineCount of [8, 0, 1, 4, 5])
      for (const headlampIntensity of [0, 25]) for (const mode of [0, .5, 1.5, 2, 2.5, 2.75, 3])
        for (const blocked of [false, true]) for (const inactive of ['none', 'sky', 'ring', 'emission', 'disabled', 'backface', 'analytic-zero', 'primitive']) {
          const env = environment(f, record, {lineCount, headlampIntensity, mode, blocked,
            analytic: inactive === 'analytic-zero' ? 0 : 1, primitive: inactive === 'primitive'});
          record.visibility.fill(NaN);
          f.initialize(env);
          if (inactive === 'sky') env.hit.t = -1;
          if (inactive === 'ring') env.hit.isRing = 1;
          if (inactive === 'emission') env.hit.emission = 1;
          if (inactive === 'disabled') env.u.flags0.y = 0;
          if (inactive === 'backface') env.hit.normal = -1;
          const demand = {lineCount, headlampIntensity, shadowMode: mode};
          const mask = f.policy.resolveDispatchMask(demand);
          const depths = f.policy.resolveDispatchDepths(demand);
          const active = env.directShadowEmitterCount();
          for (let emitter = 0; emitter < active; emitter++) {
            // Poison each reused lane, including lanes beyond the current count.
            record.samples = poisonRecord().samples;
            f.produce(env); counts.add(record.sampleCount);
            for (const [phase, run] of [[1, f.body], [2, f.character], [3, f.body]])
              if (mask[1 + emitter * 5 + phase]) for (let lane = 0; lane < depths[1 + emitter * 5 + phase]; lane++) {
                env.gid.z = lane; run(env);
              }
            f.reduce(env);
            assert.ok(Number.isFinite(record.visibility[emitter]), `eye ${eye}, emitter ${emitter}`);
          }
          assert.equal(record.emitter, active);
          assert.equal(record.queryError, 0);
          if (headlampIntensity > .001) assert.ok(Number.isFinite(record.visibility[0]));
          for (let i = 1; i <= lineCount; i++) assert.ok(Number.isFinite(record.visibility[i]));
          assert.ok(Number.isFinite(record.color) && Number.isFinite(record.solarVisibility));
        }
    assert.deepEqual([...counts].sort(), [0, 1, 3, 4, 5]);
  } finally {await f.api.stopCompilation();}
});

test('near-light state4 short write leaves poison payload dead in both query stages', async () => {
  const f = await fixture(true);
  try {
    for (const kind of [2, 3]) {
      const record = poisonRecord(), env = environment(f, record);
      f.initialize(env); record.emitter = 1; record.preparedEmitter = 2;
      record.factor = 1; record.sampleCount = 1;
      f.store(env, 0, 0, 0, 1, .01, kind);
      assert.equal(record.samples[0].state, 4);
      assert.ok(Number.isNaN(record.samples[0].origin));
      f.body(env); f.character(env); f.body(env);
      env.directShadowEmitterCount = () => 2;
      f.reduce(env);
      assert.equal(record.visibility[1], 1); assert.equal(record.queryError, 0);
    }
  } finally {await f.api.stopCompilation();}
});

test('missing producer and unfinished queries fail closed despite poisoned count/factor', async () => {
  const f = await fixture(true);
  try {
    const record = poisonRecord(), env = environment(f, record);
    f.initialize(env);
    // These are literal pre-guard loads, but neither reaches arithmetic/output
    // when preparedEmitter mismatches. Whole sample/prior loads likewise are
    // not proof that dead payload components affect any observable result.
    const reduce = f.main('directShadowReduce');
    assert.ok(reduce.indexOf('.sampleCount;') < reduce.indexOf('.preparedEmitter !='));
    assert.ok(reduce.indexOf('.factor;') < reduce.indexOf('.preparedEmitter !='));
    f.body(env); f.character(env); f.reduce(env);
    assert.equal(record.visibility[0], 0); assert.equal(record.queryError, 1);
    assert.equal(record.preparedEmitter, 0);
    for (const count of [1, 3, 4, 5, 6]) {
      f.initialize(env); record.preparedEmitter = 1;
      record.sampleCount = count; record.factor = 1;
      f.reduce(env);
      assert.equal(record.queryError, 1, 'omitted sample producer cannot silently succeed');
      assert.equal(record.visibility[0], 0);
    }
    // Sensitivity control: a pending state with poison geometry must be caught.
    f.initialize(env); record.preparedEmitter = 1; record.sampleCount = 1;
    record.samples[0].state = 2;
    assert.throws(() => f.body(env), /poison reached geometry/);
  } finally {await f.api.stopCompilation();}
});
