import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { createPrimaryGlassDemandConfig, createPrimaryGlassDemandClassifierWGSL,
  createPrimaryGlassDemandFinalizerWGSL } from '../shaders/webgpu/primary-glass-demand.mjs';

const context = { window: {} }; vm.createContext(context);
for (const name of ['wgsl-module-selector.js', 'ray-pro-gbuffer.js'])
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/' + name, import.meta.url), 'utf8'), context);
const fr = context.window.EngineWgslModuleSelector.functionRange;
const canonical = context.window.EngineShaderChunks.webgpuRay.createRayProGBufferCommonWGSL();
const classifier = createPrimaryGlassDemandClassifierWGSL(canonical, fr);
const finalizer = createPrimaryGlassDemandFinalizerWGSL();
const config = overrides => createPrimaryGlassDemandConfig({ targetWidth: 300, targetHeight: 150,
  viewWidth: 129, viewHeight: 130, ...overrides });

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

test('stages use separate passes, exact texture formats, packed triples and no transport math', () => {
  assert.match(classifier, /texture_storage_2d<rgba32float,read>/);
  assert.match(classifier, /texture_storage_2d<rgba16float,read>/);
  assert.match(classifier, /textureLoad\(glassDemandHit0,pixel\).w/);
  assert.match(classifier, /textureLoad\(glassDemandHit2,pixel\).b/);
  assert.match(finalizer, /glassTileIndirect:array<u32>/);
  for (const offset of ['', '+1u', '+2u']) assert.ok(finalizer.includes(`glassTileIndirect[index*3u${offset}]`));
  for (const source of [classifier, finalizer]) {
    assert.equal((source.match(/@compute/g) || []).length, 1);
    assert.doesNotMatch(source, /intersect|composeGlass|textureStore|workgroupBarrier|storageBarrier/);
  }
  const module = readFileSync(new URL('../shaders/webgpu/primary-glass-demand.mjs', import.meta.url), 'utf8');
  assert.match(module, /separate passes/); assert.match(module, /Skipping Glass is NOT declared safe/);
});

const rootValidator = fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || rootValidator;
test('actual Naga validates classifier and finalizer (not GPU execution)', {
  skip: !existsSync(validator) && 'WGSL validator unavailable',
}, () => {
  for (const source of [classifier, finalizer]) {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
