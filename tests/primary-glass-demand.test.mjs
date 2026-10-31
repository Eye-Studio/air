import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createPrimaryGlassDemandConfig, createPrimaryGlassDemandClassifierWGSL,
  createPrimaryGlassDemandFinalizerWGSL, createPrimaryTransmissionObservationClassifierWGSL } from '../shaders/webgpu/primary-glass-demand.mjs';

const context = { window: {} }; vm.createContext(context);
for (const name of ['wgsl-module-selector.js', 'ray-pro-gbuffer.js'])
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/' + name, import.meta.url), 'utf8'), context);
const fr = context.window.EngineWgslModuleSelector.functionRange;
const canonical = context.window.EngineShaderChunks.webgpuRay.createRayProGBufferCommonWGSL();
const classifier = createPrimaryGlassDemandClassifierWGSL(canonical, fr);
const observationClassifier = createPrimaryTransmissionObservationClassifierWGSL(canonical, fr);
const finalizer = createPrimaryGlassDemandFinalizerWGSL();
const config = overrides => createPrimaryGlassDemandConfig({ targetWidth: 300, targetHeight: 150,
  viewWidth: 129, viewHeight: 130, ...overrides });

test('legacy classifier and default unit-depth finalizer retain exact accepted source hashes', () => {
  const sha = text => createHash('sha256').update(text).digest('hex');
  assert.equal(sha(classifier), '77303ec4302038baa9dfccf40ec0ba955f4da9b33d8f7cd8e9c1fb9adbed2dc6');
  assert.equal(sha(finalizer), '9588321f9d0e7764e552434374655e0b3e405d57b30b56a0d5311419ba9b4f61');
  assert.equal(createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths: [1] }), finalizer);
});

test('preparation observation marker is isolated from rendering admission and follows validation', () => {
  const marker = ' if(all(gid==vec3u(0u))){atomicStore(&glassTileDemand[0],2u);}';
  assert.equal(observationClassifier.replace('\n' + marker, ''), classifier);
  assert.equal(observationClassifier.split(marker).length, 2);
  const entry = fr(observationClassifier, 'primaryGlassDemandMain').text;
  assert.ok(entry.indexOf('atomicStore(&glassTileDemand[0],1u)') < entry.indexOf(marker));
  assert.ok(entry.indexOf('if(any(gid.xy>=glassDemandConfig.view.zw)){return;}') < entry.indexOf(marker));
  assert.ok(entry.indexOf(marker) < entry.indexOf('let pixel='));
  assert.doesNotMatch(classifier, /atomicStore\(&glassTileDemand\[0\],2u\)/);
  assert.throws(() => createPrimaryTransmissionObservationClassifierWGSL('', null));
});

// Execute the actual scalar source predicates under explicitly translated CPU
// integer conversions. This is NOT GPU execution or arbitrary WGSL evaluation.
const unpackBody = fr(canonical, 'unpackHitFlags').text.split('{').slice(1).join('{').slice(0, -1);
const unpack = new Function('flags', 'select', 'vec4f', 'f32', 'i32', unpackBody);
const unpackCPU = flags => unpack(flags, (a, b, c) => c ? b : a, (...v) => v, Math.trunc, Math.trunc);
const predicateBody = fr(classifier, 'glassDemandPixel').text.split('{').slice(1).join('{').slice(0, -1)
  .replace(/\b(\d+)u\b/g, '$1').replace(/flags\.z/g, 'flags[2]').replace(/flags\.w/g, 'flags[3]');
const predicate = new Function('depth', 'packed', 'glassDemandConfig', 'glassDemandFinite', 'floor', 'u32', 'unpackHitFlags', predicateBody);
const demand = (depth, packed, water) => predicate(depth, packed, { grid: { w: Number(water) } },
  Number.isFinite, Math.floor, n => n >>> 0, unpackCPU);

test('actual canonical decoder is copied verbatim and source drift fails closed', () => {
  assert.equal(fr(classifier, 'unpackHitFlags').text, fr(canonical, 'unpackHitFlags').text);
  assert.throws(() => createPrimaryGlassDemandClassifierWGSL(canonical.replace('flags + 0.01', 'flags + 0.02'), fr), /drift/);
  assert.throws(() => createPrimaryGlassDemandClassifierWGSL(canonical + '\n' + fr(canonical, 'unpackHitFlags').text, fr));
  assert.throws(() => createPrimaryGlassDemandClassifierWGSL('', null));
});

test('all known flags and exact depth-zero boundary match production eligibility with optional water', () => {
  for (let flags = 0; flags <= 95; flags++) {
    if ((flags & ~95) !== 0) continue;
    for (const depth of [-100, -1e-30, -0, 0, 1e-30, 100]) for (const water of [false, true]) {
      assert.equal(demand(depth, flags, water), depth >= 0 && ((flags & 4) !== 0 || (water && (flags & 8) !== 0)),
        JSON.stringify({ flags, depth, water }));
    }
  }
  for (const flags of [18, 80]) assert.equal(demand(0, flags, true), false);
});

test('unknown, nonfinite and fractional flags/depth conservatively retain work before casts', () => {
  for (const flags of [NaN, Infinity, -Infinity, -1, 0.5, 32, 96, 128, 65504])
    for (const depth of [-1, 0, 100]) assert.equal(demand(depth, flags, false), true);
  for (const depth of [NaN, Infinity, -Infinity]) assert.equal(demand(depth, 0, false), true);
  const body = fr(classifier, 'glassDemandPixel').text;
  assert.ok(body.indexOf('!glassDemandFinite') < body.indexOf('u32(packed)'));
  assert.match(classifier, /bitcast<u32>\(value\)&0x7f800000u/);
});

test('bounded config represents partial stereo tiles with local row-major ownership', () => {
  const c = config({ viewOffsetX: 150, waterEnabled: true });
  assert.deepEqual(Array.from(c.uniforms), [150, 0, 129, 130, 128, 2, 2, 1, 300, 150, 4, 0]);
  assert.deepEqual(c.classifierWorkgroups, [17, 17, 1]);
  assert.deepEqual(c.finalizerWorkgroups, [1, 1, 1]);
  assert.equal(c.demandBytes, 20); assert.equal(c.indirectBytes, 48);
  const oracle = Array.from({ length: c.tileCount }, (_, index) => {
    const x = index % c.tilesX, y = Math.floor(index / c.tilesX);
    return [Math.ceil(Math.min(128, 129 - x * 128) / 8), Math.ceil(Math.min(128, 130 - y * 128) / 8), 1];
  });
  assert.deepEqual(oracle, [[16, 16, 1], [1, 16, 1], [16, 1, 1], [1, 1, 1]]);
  assert.match(classifier, /pixel=vec2i\(glassDemandConfig.view.xy\+gid.xy\)/);
  assert.match(classifier, /1u\+tile.y\*glassDemandConfig.grid.y\+tile.x/);
  assert.match(finalizer, /extent=min\(vec2u\(glassDemandConfig.grid.x\),glassDemandConfig.view.zw-tile\*glassDemandConfig.grid.x\)/);
  assert.match(finalizer, /groups=vec3u\(\(extent\+vec2u\(7u\)\)\/8u,1u\)/);
  assert.equal(config({ targetWidth: 1, targetHeight: 1, viewWidth: 1, viewHeight: 1 }).tileCount, 1);
  assert.equal(config({ targetWidth: 16384, targetHeight: 16384, viewWidth: 16384, viewHeight: 16384 }).tileCount, 16384);
});

test('invalid host configs reject; GPU invalid config cannot certify all-zero indirect work', () => {
  for (const bad of [{ viewWidth: 0 }, { targetWidth: 16385 }, { viewHeight: 1.5 }, { tileSize: 0 },
    { tileSize: 257 }, { viewOffsetX: -1 }, { viewOffsetX: 200 }, { viewOffsetY: 30 },
    { waterEnabled: 1 }, { viewWidth: NaN }, { viewWidth: 300, tileSize: 1, targetHeight: 300, viewHeight: 300 }])
    assert.throws(() => config(bad), /config|budget/);
  assert.match(classifier, /atomicStore\(&glassTileDemand\[0\],1u\)/);
  assert.match(finalizer, /var groups=vec3u\(0xffffffffu\)/);
  assert.ok(finalizer.indexOf('atomicLoad(&glassTileDemand[0])==0u') < finalizer.indexOf('groups=vec3u(0u)'));
  assert.match(finalizer, /arrayLength\(&glassTileIndirect\)==glassDemandConfig.limits.z\*3u/);
  assert.match(classifier, /arrayLength\(&glassTileDemand\)==c.limits.z\+1u/);
});

test('same-view tile oracle retains mixed demand, ignores sibling eye and resets empty work', () => {
  const c = config({ viewOffsetX: 150, waterEnabled: true });
  const image = new Map([[`149,0`, [0, 4]], [`150,0`, [0, 4]], [`278,0`, [0, 8]],
    [`150,129`, [-1, 4]], [`278,129`, [NaN, 0]]]);
  const classify = () => {
    const tiles = new Uint32Array(c.tileCount);
    for (let y = 0; y < 130; y++) for (let x = 0; x < 129; x++) {
      const [depth, flags] = image.get(`${150 + x},${y}`) || [-1, 0];
      if (demand(depth, flags, true)) tiles[Math.floor(y / 128) * 2 + Math.floor(x / 128)] = 1;
    }
    return Array.from(tiles);
  };
  assert.deepEqual(classify(), [1, 1, 0, 1]);
  image.clear(); image.set('149,0', [0, 4]);
  assert.deepEqual(classify(), [0, 0, 0, 0]);
  assert.match(finalizer, /if\(atomicLoad\(&glassTileDemand\[1u\+index\]\)!=0u\)/);
  assert.ok(finalizer.indexOf('groups=vec3u(0u)') < finalizer.indexOf('if(atomicLoad(&glassTileDemand[1u+index])!=0u)'));
});

test('dispatch-depth banks are bounded, unique, dense, owned and frozen without changing uniform ABI', () => {
  const depths = [1, 3, 12], c = config({ dispatchDepths: depths });
  assert.deepEqual(c.dispatchDepths, depths); assert.notEqual(c.dispatchDepths, depths);
  assert.equal(Object.isFrozen(c.dispatchDepths), true);
  depths[0] = 64; depths.push(2); assert.deepEqual(c.dispatchDepths, [1, 3, 12]);
  assert.throws(() => c.dispatchDepths.push(2), TypeError);
  assert.equal(c.uniforms.byteLength, 48); assert.deepEqual(c.uniforms, config().uniforms);
  assert.equal(c.indirectBytes, c.tileCount * 12 * 3); assert.equal(c.demandBytes, config().demandBytes);
  assert.deepEqual(c.finalizerWorkgroups, [Math.ceil(c.tileCount * 3 / 64), 1, 1]);
  assert.deepEqual(config().dispatchDepths, [1]);
  for (const invalid of [null, true, false, 1, {}, new Uint32Array([1, 3]), [], [1, 1], [0], [65],
    [1.5], [NaN], [Infinity], [true], [false], ['3'], [undefined], Array(1), [1, , 3],
    Array.from({ length: 9 }, (_, i) => i + 1)]) {
    assert.throws(() => config({ dispatchDepths: invalid }), /dispatch depths/);
    assert.throws(() => createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths: invalid }), /dispatch depths/);
  }
  const inherited = Array(1); Object.setPrototypeOf(inherited, Object.assign(Object.create(Array.prototype), { 0: 1 }));
  assert.throws(() => config({ dispatchDepths: inherited }), /dense/);
  const max = config({ targetWidth: 256, targetHeight: 256, viewWidth: 256, viewHeight: 256,
    tileSize: 1, dispatchDepths: [1, 2, 3, 4, 8, 12, 32, 64] });
  assert.equal(max.tileCount, 65536); assert.equal(max.indirectBytes, 6291456);
  assert.deepEqual(max.finalizerWorkgroups, [8192, 1, 1]);
});

// This CPU mapping oracle extracts bank/tile expressions and the depth constant
// from generated source; it is not a WGSL interpreter or GPU execution claim.
function bankMapping(source, c, active) {
  const literal = source.match(/const glassDemandDispatchDepths=array<u32,\d+>\(([^)]+)\)/)[1];
  const depths = literal.split(',').map(value => Number(value.slice(0, -1)));
  const mapping = source.match(/let tileIndex=index%glassDemandConfig.limits.z;\s*let bankIndex=index\/glassDemandConfig.limits.z;/)[0];
  const locate = new Function('index', 'glassDemandConfig', mapping
    .replace('index/glassDemandConfig.limits.z', 'Math.floor(index/glassDemandConfig.limits.z)')
    + '\nreturn [bankIndex,tileIndex];');
  const result = [];
  for (let output = 0; output < c.tileCount * depths.length; output++) {
    const [bank, tile] = locate(output, { limits: { z: c.tileCount } });
    const x = tile % c.tilesX, y = Math.floor(tile / c.tilesX);
    const width = Math.min(c.uniforms[4], c.uniforms[2] - x * c.uniforms[4]);
    const height = Math.min(c.uniforms[4], c.uniforms[3] - y * c.uniforms[4]);
    result.push(...(active[tile] ? [Math.ceil(width / 8), Math.ceil(height / 8), depths[bank]] : [0, 0, 0]));
  }
  return new Uint32Array(result);
}

test('bank-major mapping preserves all flag/depth eligibility, stereo partial XY and exact Z3/Z12', () => {
  for (const depths of [[1, 3, 12], [12, 1, 3], [3], [64]]) {
    const shader = createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths: depths });
    const c = config({ viewOffsetX: 150, waterEnabled: true, dispatchDepths: depths });
    assert.match(shader, new RegExp('arrayLength\\(&glassTileIndirect\\)==glassDemandConfig.limits.z\\*3u\\*' + depths.length + 'u'));
    assert.match(shader, /glassTileDemand\[1u\+tileIndex\]/);
    assert.match(shader, /groups=vec3u\(\(extent\+vec2u\(7u\)\)\/8u,glassDemandDispatchDepths\[bankIndex\]\)/);
    assert.ok(shader.indexOf('glassDemandConfigValid()') < shader.indexOf('let bankIndex='));
    for (let flags = 0; flags <= 95; flags++) {
      if ((flags & ~95) !== 0) continue;
      for (const water of [false, true]) {
        const active = [demand(-0, flags, water), demand(-1, flags, water), demand(100, flags, water), demand(NaN, flags, water)];
        const eligible = (flags & 4) !== 0 || water && (flags & 8) !== 0;
        const expected = depths.flatMap(z => [eligible ? [16, 16, z] : [0, 0, 0], [0, 0, 0],
          eligible ? [16, 1, z] : [0, 0, 0], [1, 1, z]].flat());
        assert.deepEqual(bankMapping(shader, c, active), new Uint32Array(expected));
      }
    }
    assert.ok(bankMapping(shader, c, [false, false, false, false]).every(value => value === 0));
    const full = bankMapping(shader, c, [true, true, true, true]);
    depths.forEach((z, bank) => assert.deepEqual(Array.from(full.subarray(bank * c.tileCount * 3 + 9, bank * c.tileCount * 3 + 12)), [1, 1, z]));
    assert.match(shader, /var groups=vec3u\(0xffffffffu\)/);
    assert.match(shader, /glassTileIndirect\[index\*3u\+2u\]=groups.z/);
  }
});

test('stages use separate passes, exact texture formats, packed triples and no transport math', () => {
  assert.match(classifier, /texture_storage_2d<rgba32float,read>/);
  assert.match(classifier, /texture_storage_2d<rgba16float,read>/);
  assert.match(classifier, /textureLoad\(glassDemandHit0,pixel\).w/);
  assert.match(classifier, /textureLoad\(glassDemandHit2,pixel\).b/);
  assert.match(finalizer, /glassTileIndirect:array<u32>/);
  for (const offset of ['', '+1u', '+2u']) assert.ok(finalizer.includes(`glassTileIndirect[index*3u${offset}]`));
  for (const source of [classifier, finalizer,
    createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths: [1, 3, 12] }),
    createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths: [64] }),
    createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths: [1, 2, 3, 4, 8, 12, 32, 64] })]) {
    assert.equal((source.match(/@compute/g) || []).length, 1);
    assert.doesNotMatch(source, /intersect|composeGlass|textureStore|workgroupBarrier|storageBarrier/);
  }
  const module = readFileSync(new URL('../shaders/webgpu/primary-glass-demand.mjs', import.meta.url), 'utf8');
  assert.match(module, /separate passes/); assert.match(module, /Skipping Glass is NOT declared safe/);
});

const rootValidator = fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || rootValidator;
test('actual Naga validates classifiers and finalizer (not GPU execution)', {
  skip: !existsSync(validator) && 'WGSL validator unavailable',
}, () => {
  for (const source of [classifier, observationClassifier, finalizer,
    createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths: [1, 3, 12] }),
    createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths: [64] }),
    createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths: [1, 2, 3, 4, 8, 12, 32, 64] })]) {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
