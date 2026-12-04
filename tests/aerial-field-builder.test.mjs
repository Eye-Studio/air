import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, window } = await loadRayTransport('direct');
const { build } = window.EngineAerialField;
const selector = window.EngineWgslModuleSelector;
const fn = (s, n) => selector.functionRange(s, n).text;
const params = { maxSpheres: 1, worldGeometry: true, primaryWater: false,
  primarySkyDeferred: false, pruneStageFunctions: false };
const input = (extra = {}) => manifest.buildRayPassWGSL(ray, 'atmosphere', { ...params, ...extra });
const source = input();
const output = build(source);
const producer = fn(output.producer, 'aerialFieldMain');
const resolve = fn(output.resolve, 'atmosphereMain');

function producerResources(s) {
  const pruned = selector.selectStageModuleSource(s, 'aerialFieldMain');
  const masked = selector.maskStageComments(pruned);
  const declarations = [...masked.matchAll(/@group\(1\)\s*@binding\((\d+)\)\s*var\s+(\w+)[^;]*;/g)];
  // The selector retains unused global declarations. Inspect references in the
  // reachable function closure, not the mere presence of a binding declaration.
  const bodies = masked.replace(/@group\([^;]+;/g, '');
  const resources = declarations.filter(([, , name]) => new RegExp(`\\b${name}\\b`).test(bodies))
    .map(([, binding, name]) => [Number(binding), name]);
  assert.deepEqual(resources, [[0, 'gbufHit0'], [2, 'gbufHit2'], [10, 'aerialField'], [11, 'aerialFieldTransmission']]);
  const operations = [...bodies.matchAll(/\btexture(Load|Store|Dimensions)\(\s*(\w+)/g)];
  const group1 = new Set(declarations.map(([, , name]) => name));
  const reads = [...new Set(operations.filter(([ , op, name]) => op === 'Load' && group1.has(name))
    .map(([, , name]) => name))].sort();
  const writes = [...new Set(operations.filter(([ , op, name]) => op === 'Store' && group1.has(name))
    .map(([, , name]) => name))].sort();
  assert.deepEqual(reads, ['gbufHit0', 'gbufHit2']);
  assert.deepEqual(writes, ['aerialField', 'aerialFieldTransmission']);
  assert.doesNotMatch(pruned, /\bloadPrimaryHit\s*\(/);
}

test('reachable producer resources use only owner bindings 0, 2, 10', () => {
  producerResources(output.producer);
  assert.match(producer, /let leader = textureLoad\(gbufHit0, leaderPixel\);/);
  assert.match(producer, /unpackHitFlags\(textureLoad\(gbufHit2, pixel\).b\).z/);
  assert.match(producer, /integrateAtmosphereToResolvedSurface\(rd, leader.w\)/);
  assert.match(resolve, /loadPrimaryHit\(pixel\)/);
  assert.match(resolve, /let leaderDepth = textureLoad\(gbufHit0, leaderPixel\).w;/);
  assert.doesNotMatch(resolve, /loadPrimaryHit\(leaderPixel\)/);
  // Verify the closure check catches indirect reads, not just entry text.
  assert.throws(() => producerResources(output.producer.replace(
    'let leader = textureLoad(gbufHit0, leaderPixel);', 'let leader = loadPrimaryHit(leaderPixel);')));
});

test('dense independent producer and full-resolution resolve have explicit resource contracts', () => {
  for (const [kind, entry, access] of [['producer', producer, 'write'], ['resolve', resolve, 'read']]) {
    assert.match(output[kind], new RegExp(`@group\\(1\\) @binding\\(10\\) var aerialField: texture_storage_2d<rgba32float, ${access}>;`));
    assert.match(output[kind], new RegExp(`@group\\(1\\) @binding\\(11\\) var aerialFieldTransmission: texture_storage_2d<rgba32float, ${access}>;`));
    assert.match(output[kind], /@compute @workgroup_size\(8, 8\)/);
    assert.doesNotMatch(output[kind], /var<workgroup>|workgroupBarrier|storageBarrier|local_invocation_id/);
    assert.equal((entry.match(/integrateAtmosphereToResolvedSurface\(/g) || []).length, 1);
    assert.equal(fn(output[kind], 'integrateAtmosphereToResolvedSurface'), fn(source, 'integrateAtmosphereToResolvedSurface'));
    assert.equal(output[kind].slice(0, source.indexOf('fn applyProEffectsAtmos(')),
      source.slice(0, source.indexOf('fn applyProEffectsAtmos(')));
    const bindings = output[kind].match(/@group\([^\n]+/g);
    assert.deepEqual(bindings.slice(0, -2), source.match(/@group\([^\n]+/g));
  }
  assert.match(producer, /let base = gid.xy \* 2u;/);
  assert.match(producer, /let coarse = gid.xy;/);
  assert.match(resolve, /let coarse = gid.xy \/ 2u;/);
  assert.doesNotMatch(producer + resolve, /uEyeOffsetX|local_invocation|% 2u/);
  assert.match(producer, /textureStore\(aerialFieldTransmission, coord, vec4f\(0.0, 0.0, 0.0, -1.0\)\)/);
  assert.match(producer, /vec4f\(0.0, 0.0, 0.0, -1.0\)/);
  assert.match(resolve, /if \(leaderLayer.a >= 0.0\)/);
  assert.match(resolve, /hit.t > 0.0 && hit.isRing < 0.5 && u.atmosphereParams.z > 0.5 && !waterContains\(uCamPos\(\)\)/);
  assert.match(resolve, /integrateAtmosphereToResolvedSurface\(rd, hit.t\)/);
  assert.match(resolve, /aerialFieldRescaleLayer\(leaderLayer, hit.t \/ leaderDepth\)/);
});

test('cloned compositor preserves staged color, clouds, glow and Direct sky', () => {
  const original = fn(source, 'applyProEffectsAtmos');
  const branch = original.slice(original.indexOf('    var atmosphereLayer:'), original.indexOf('    color = color *'));
  const restored = fn(output.resolve, 'applyProEffectsAtmosLayer')
    .replace('fn applyProEffectsAtmosLayer(', 'fn applyProEffectsAtmos(')
    .replace(', atmosphereLayer: vec4f)', ')');
  assert.equal(restored, original.replace(branch, ''));
  for (const s of Object.values(output)) for (const n of ['applyProEffectsAtmos', 'integrateAtmosphereSegment',
    'getPrimarySkyColor', 'getSkyColorInternal', 'integrateClouds']) assert.equal(fn(s, n), fn(source, n));
  assert.match(resolve, /let staged = textureLoad\(fxTemp, pixel\);\s*var color = staged.rgb;/);
  assert.match(resolve, /applyProEffectsAtmosLayer\(rd, hit, color, hit.t, true, atmosphereLayer\)/);
  assert.match(resolve, /textureStore\(fxColor, pixel, vec4f\(color, 1.0\)\)/);
  assert.doesNotMatch(resolve, /getPrimarySkyColor|quantizeToF16|integrateClouds/);
  const direct = manifest.buildRayPassWGSL(ray, 'direct', params);
  build(source);
  assert.equal(manifest.buildRayPassWGSL(ray, 'direct', params), direct);
});

test('rejects unknown policies, anchors, bindings and mutated canonical dependencies', () => {
  // primaryWater does not alter this pass's source; the source-only API cannot
  // attest to that caller flag. Runtime underwater eligibility is tested below.
  assert.equal(input({ primaryWater: true }), source);
  for (const bad of [null, {}, '', input({ worldGeometry: false }),
    input({ pruneStageFunctions: true }), input({ primarySkyDeferred: true }),
    output.producer, output.resolve, source + '\n// cached custom policy',
    source + '\nfn applyProEffectsAtmosLayer() {}', source + '\n// atmosphereCooperative',
    source + '\n@group(1) @binding(10) var collision: texture_storage_2d<rgba32float, read>;',
    source + '\n@group(1) @binding(11) var collisionRgb: texture_storage_2d<rgba32float, read>;',
    source + ray.createRayEffectsAtmosEntryWGSL(),
    source.replace('hit1.t > 0.0', 'hit1.t >= 0.0'),
    source.replace('color = color + u.lightColor.xyz * glow;', 'color = color;'),
    source.replace('let cloudLayer = integrateClouds', 'let cloudLayer = unknownClouds'),
    source.replace('integrateAtmosphereToResolvedSurface(rd, hit1.t)', 'integrateAtmosphereToResolvedSurface(rd, atmosphereDist)')]) {
    assert.throws(() => build(bad), undefined, typeof bad === 'string' ? `unchanged=${bad === source}, length=${bad.length}` : String(bad));
  }
});

// Execute the generated producer's mapping and gate, not a separately retyped
// eligibility model. Vector operations are lowered only for this scalar oracle.
function runProducer(shader, width, height, offset, targetWidth, hits = new Map(), on = 1, wet = false) {
  let body = fn(shader, 'aerialFieldMain').split('{').slice(1).join('{').slice(0, -1);
  for (const [a, b] of [
    ['gid.xy', 'gid'], ['vec2u(uResolution())', 'viewSize'],
    ['any(coarse >= (view + vec2u(1u)) / 2u)', 'coarse.some((v,i) => v >= Math.ceil(view[i]/2))'],
    ['vec2i(coarse)', 'coarse'], ['gid * 2u', 'gid.map(v => v*2)'],
    ['any(base + vec2u(1u) >= view)', 'base.some((v,i) => v+1 >= view[i])'],
    ['vec3u(base, 0u)', 'base'], ['vec3u(base + vec2u(x, y), 0u)', '[base[0]+x,base[1]+y]'],
    ['any(vec2u(leaderPixel) >= dims)', 'outside(leaderPixel)'],
    ['any(vec2u(pixel) >= dims)', 'outside(pixel)'],
    ['u.atmosphereParams.z', 'on'], ['waterContains(uCamPos())', 'wet'],
    ['textureDimensions(gbufHit0)', '[targetWidth,height]'],
    ['proCameraRay(proScreenUv(leaderPixel, dims), vec2f(0.0), 0.0)', 'leaderPixel'],
  ]) body = body.replaceAll(a, b);
  body = body.replace(/\bvar\b/g, 'let').replace(/\b(\d+)u\b/g, '$1');
  const writes = new Map(), calls = [], reads = [];
  const execute = new Function('gid', 'viewSize', 'targetWidth', 'height', 'on', 'wet',
    'outside', 'proPixelCoord', 'textureLoad', 'unpackHitFlags', 'gbufHit0', 'gbufHit2',
    'textureStore', 'aerialField', 'aerialFieldTransmission', 'vec4f',
    'integrateAtmosphereToResolvedSurface', 'min', 'max', 'abs', 'dot', body);
  const outside = p => p[0] < 0 || p[1] < 0 || p[0] >= targetWidth || p[1] >= height;
  for (let y = 0; y < Math.ceil(height / 16) * 8; y++) {
    for (let x = 0; x < Math.ceil(width / 16) * 8; x++) execute([x, y], [width, height], targetWidth, height, on, wet,
      outside, p => p[0] >= width || p[1] >= height ? [-1, -1] : [p[0] + offset, p[1]],
      (resource, p) => {
        assert.ok(!outside(p)); reads.push(p);
        const hit = hits.get(p.join()) ?? { t: 100, isRing: 0, normal: [0, 0, 1] };
        if (resource === 'hit0') return { w: hit.t, xyz: hit.normal };
        assert.equal(resource, 'hit2');
        // Unrelated gravity/character/water/rigid bits must not reject a quad.
        return { b: 1 + 2 + 8 + 64 + (hit.isRing >= 0.5 ? 4 : 0) };
      },
      flags => ({ z: (Math.trunc(flags + 0.01) & 4) !== 0 ? 1 : 0 }), 'hit0', 'hit2',
      (resource, p, v) => writes.set(`${resource}:${p.join()}`, v), 'aerialField', 'aerialFieldTransmission', (...v) => v,
      (p, t) => { calls.push([p, t]); return [p[0], p[1], t, 0.2]; },
      Math.min, Math.max, Math.abs, (a, b) => a.reduce((s, v, i) => s + v * b[i], 0));
  }
  return { writes, calls, reads };
}

test('generated dense mapping: odd/partial views, stereo offsets and target clipping', () => {
  for (const w of [1, 2, 3, 15, 16, 17, 31, 32, 33]) for (const h of [1, 2, 3, 15, 17]) {
    for (const offset of [0, 1, 19, w]) {
      const { writes, calls, reads } = runProducer(output.producer, w, h, offset, w + offset);
      assert.equal(writes.size, Math.ceil(w / 2) * Math.ceil(h / 2) * 2);
      assert.equal(calls.length, Math.floor(w / 2) * Math.floor(h / 2));
      for (let y = 0; y < Math.ceil(h / 2); y++) for (let x = 0; x < Math.ceil(w / 2); x++) {
        const layer = writes.get(`aerialField:${[x, y].join()}`);
        assert.deepEqual(layer, x * 2 + 1 < w && y * 2 + 1 < h ? [x * 2 + offset, y * 2, 100, 0.2] : [0, 0, 0, -1]);
        assert.deepEqual(writes.get(`aerialFieldTransmission:${[x, y].join()}`), [0, 0, 0, -1]);
      }
      assert.ok(reads.every(p => p[0] >= offset && p[0] < offset + w));
    }
  }
  assert.equal(runProducer(output.producer, 4, 4, 3, 6).calls.length, 2);
});

test('generated all-four gate: inclusive thresholds, strict positive, rings, atmosphere and water', () => {
  for (const [depth, delta, normal, ring, expected] of [
    [100, 1, 1, 0, true], [100, 1.001, 1, 0, false],
    [10000, 2, 1, 0, true], [10000, 2.001, 1, 0, false],
    [0.1, 0.00999, 1, 0, true], [0.1, 0.0101, 1, 0, false],
    [100, 0, 0.9999, 0, true], [100, 0, 0.99989, 0, false],
    [0, 0, 1, 0, false], [-1, 0, 1, 0, false], [100, 0, 1, 0.5, false],
    [NaN, 0, 1, 0, false], [100, 0, NaN, 0, false],
  ]) for (const member of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const hits = new Map();
    for (const p of [[0, 0], [1, 0], [0, 1], [1, 1]]) hits.set(p.join(), { t: depth, isRing: 0, normal: [0, 0, 1] });
    hits.set(member.join(), { t: depth + delta, isRing: ring, normal: [0, 0, normal] });
    // Changing the leader changes the tolerance reference (and its self dot).
    if (member.join() === '0,0' && (delta !== 0 || normal !== 1)) continue;
    const r = runProducer(output.producer, 2, 2, 0, 2, hits);
    assert.equal(r.calls.length, Number(expected));
    assert.equal(r.writes.get(`aerialField:0,0`)[3] >= 0, expected);
  }
  for (const [on, wet] of [[0, false], [0.5, false], [NaN, false], [1, true]]) {
    const r = runProducer(output.producer, 2, 2, 0, 2, new Map(), on, wet);
    assert.equal(r.calls.length, 0);
    assert.deepEqual(r.writes.get('aerialField:0,0'), [0, 0, 0, -1]);
  }
});

function runResolve(shader, gid, offset, field, hit, on = 1, wet = false) {
  const entry = fn(shader, 'atmosphereMain');
  let body = entry.slice(entry.indexOf('  var atmosphereLayer ='), entry.indexOf('  let staged ='));
  body = body.replaceAll('gid.xy / 2u', 'gid.map(v => Math.floor(v/2))')
    .replaceAll('vec2i(coarse)', 'coarse')
    .replaceAll('vec3u(coarse * 2u, 0u)', 'coarse.map(v => v*2)')
    .replaceAll('u.atmosphereParams.z', 'on').replaceAll('waterContains(uCamPos())', 'wet')
    .replaceAll('var ', 'let ');
  const calls = [], corrections = [], reads = [];
  const execute = new Function('gid', 'hit', 'rd', 'on', 'wet', 'aerialField', 'vec4f', 'textureLoad',
    'gbufHit0', 'proPixelCoord', 'aerialFieldRescaleLayer', 'integrateAtmosphereToResolvedSurface',
    body + '\nreturn atmosphereLayer;');
  const layer = execute(gid, hit, gid, on, wet, null, () => 'zero',
    (resource, p) => {
      if (resource === 'hit0') {
        assert.deepEqual(p, [Math.floor(gid[0] / 2) * 2 + offset, Math.floor(gid[1] / 2) * 2]);
        return { w: 100 };
      }
      assert.equal(resource, null);
      reads.push(p); const v = field.get(p.join()); assert.ok(v); return { a: v[3], value: v };
    }, 'hit0',
    p => [p[0] + offset, p[1]],
    (v, ratio) => { corrections.push(ratio); return v.value; },
    (rd, t) => { calls.push([rd, t]); return 'exact'; });
  return { layer, calls, corrections, reads };
}

test('generated resolve dataflow: own-lane fallback, local coarse reads and leader depth ratio', () => {
  const fieldMap = writes => new Map([...writes].filter(([key]) => key.startsWith('aerialField:'))
    .map(([key, value]) => [key.slice('aerialField:'.length), value]));
  for (const w of [1, 3, 16, 17]) for (const h of [1, 3, 16, 17]) for (const offset of [0, 1, 23]) {
    const { writes } = runProducer(output.producer, w, h, offset, w + offset);
    const field = fieldMap(writes);
    let exact = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const r = runResolve(output.resolve, [x, y], offset, field, { t: 100.5, isRing: 0 });
      assert.deepEqual(r.reads, [[Math.floor(x / 2), Math.floor(y / 2)]]);
      const full = (x & ~1) + 1 < w && (y & ~1) + 1 < h;
      assert.equal(r.calls.length, full ? 0 : 1);
      assert.deepEqual(r.corrections, full ? [1.005] : []);
      if (full) assert.deepEqual(r.layer, [(x & ~1) + offset, y & ~1, 100, 0.2]);
      else { assert.equal(r.layer, 'exact'); assert.deepEqual(r.calls, [[[x, y], 100.5]]); exact++; }
    }
    assert.equal(exact, w * h - Math.floor(w / 2) * Math.floor(h / 2) * 4);
  }
  for (const [hit, on, wet] of [[{ t: 0, isRing: 0 }, 1, false],
    [{ t: -1, isRing: 0 }, 1, false], [{ t: 100, isRing: 0.5 }, 1, false],
    [{ t: 100, isRing: 0 }, 0.5, false], [{ t: 100, isRing: 0 }, 1, true]]) {
    const r = runResolve(output.resolve, [1, 1], 23, new Map(), hit, on, wet);
    assert.deepEqual(r, { layer: 'zero', calls: [], corrections: [], reads: [] });
  }
});

function rescaler(s) {
  const helper = fn(s, 'aerialFieldRescaleLayer');
  const body = helper.slice(helper.indexOf('{') + 1, -1)
    .replace('vec4f(leaderLayer.rgb * ratio,', 'pack(leaderLayer, ratio,')
    .replace('vec4f(leaderLayer.rgb * (alpha / leaderLayer.a), alpha)', 'pack(leaderLayer, alpha / leaderLayer.a, alpha)')
    .replaceAll('leaderLayer.a', 'leaderLayer[3]');
  const evaluate = new Function('leaderLayer', 'ratio', 'pack', 'clamp', 'exp', 'log', 'max', body);
  return (v, r) => evaluate(v, r, (v, s, a) => [...v.slice(0, 3).map(x => x * s), a],
    (v, lo, hi) => Math.min(hi, Math.max(lo, v)), Math.exp, Math.log, Math.max);
}

test('generated homogeneous transfer: identity, tiny linear, saturated and Beer-Lambert oracle', () => {
  const scale = rescaler(output.resolve);
  for (const a of [0, 1e-12, 1e-6, 0.1, 0.8, 1]) {
    const layer = [0.2, 0.7, 2, a];
    assert.equal(scale(layer, 1), layer);
  }
  for (const r of [0.99, 0.995, 1.005, 1.01]) {
    const opaque = [0.2, 0.7, 2, 1];
    assert.equal(scale(opaque, r), opaque);
    for (const a of [0, 1e-12, 1e-8, 1e-6]) assert.deepEqual(scale([0.2, 0.7, 2, a], r), [0.2 * r, 0.7 * r, 2 * r, a * r]);
    for (const tau of [1e-12, 1e-6, 1e-5, 0.3, 2, 12]) {
      const a = -Math.expm1(-tau), expected = -Math.expm1(-tau * r);
      const result = scale([0.2 * a, 0.7 * a, 2 * a, a], r);
      for (const [i, k] of [0.2, 0.7, 2, 1].entries()) assert.ok(Math.abs(result[i] - k * expected) < 2e-13);
    }
  }
});

const runtimeRay = manifest.createRuntimeRaySourceProvider(ray);
const rgbSource = manifest.buildRayPassWGSL(runtimeRay, 'atmosphere', params);
const rgbOutput = build(rgbSource);

test('RGB runtime transport keeps per-channel transmission on binding 11', () => {
  const rgbProducer = fn(rgbOutput.producer, 'aerialFieldMain');
  const rgbResolve = fn(rgbOutput.resolve, 'atmosphereMain');
  assert.match(rgbProducer, /textureStore\(aerialFieldTransmission, coord, vec4f\(atmosphereLayer.transmission, 0.0\)\)/);
  assert.match(rgbResolve, /textureLoad\(aerialFieldTransmission, vec2i\(coarse\)\)/);
  assert.match(rgbResolve, /aerialFieldRescaleAtmosphereLayer\(/);
  assert.doesNotMatch(rgbResolve, /aerialFieldUnpackLayer|vec3f\(1.0 - packed\.a\)/);
  assert.doesNotMatch(output.producer, /textureStore\(aerialFieldTransmission, coord, vec4f\(atmosphereLayer.transmission/);
  assert.doesNotMatch(resolve, /textureLoad\(aerialFieldTransmission/);
});

test('RGB transmission pack and ratio=1 rescale preserve adversarial channels', () => {
  const scale = rescaler(rgbOutput.resolve);
  assert.match(fn(rgbOutput.resolve, 'aerialFieldRescaleTransmission'), /log\(max\(trans, vec3f\(1e-8\)\)\) \* vec3f\(ratio\)/);
  const rescaleTrans = (trans, ratio) => {
    if (ratio === 1) return [...trans];
    return trans.map(t => Math.min(1, Math.max(0, Math.exp(Math.log(Math.max(t, 1e-8)) * ratio))));
  };
  const pack = (scatter, transmission) => {
    const alpha = 1 - Math.min(1, Math.max(0, transmission[0] * 0.299 + transmission[1] * 0.587 + transmission[2] * 0.114));
    return [...scatter, alpha];
  };
  const cases = [
    { scatter: [0.1, 0.2, 0.3], transmission: [0.2, 0.5, 0.9] },
    { scatter: [1.0, 0.0, 0.5], transmission: [0.95, 0.15, 0.4] },
  ];
  for (const sample of cases) {
    const packed = pack(sample.scatter, sample.transmission);
    assert.deepEqual(scale(packed, 1), packed);
    assert.deepEqual(rescaleTrans(sample.transmission, 1), sample.transmission);
    const expectedHalf = sample.transmission.map(t => Math.min(1, Math.max(0, Math.sqrt(t))));
    const uneven = rescaleTrans(sample.transmission, 0.5);
    assert.ok(new Set(uneven).size > 1);
    uneven.forEach((v, i) => assert.ok(Math.abs(v - expectedHalf[i]) < 1e-12));
  }
});

test('actual Naga: all canonical relief/cloud/line variants, both full and stage-pruned modules', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, () => {
  for (const globalRelief of [undefined, false, true]) for (const cloudTransport of [false, true]) {
    for (const lineLighting of [undefined, false, true]) {
      const pair = build(input({ globalRelief, cloudTransport, lineLighting }));
      for (const [kind, entry] of [['producer', 'aerialFieldMain'], ['resolve', 'atmosphereMain']]) {
        const pruned = selector.selectStageModuleSource(pair[kind], entry);
        if (kind === 'producer') producerResources(pair[kind]);
        assert.equal((pruned.match(/\bintegrateAtmosphereToResolvedSurface\(/g) || []).length, 2, 'one definition and one call');
        for (const module of [pair[kind], pruned]) {
          const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: module, encoding: 'utf8', timeout: 30000 });
          assert.equal(result.status, 0, `${kind}: ${result.error || ''}\n${result.stdout}\n${result.stderr}`);
        }
      }
    }
  }
});
