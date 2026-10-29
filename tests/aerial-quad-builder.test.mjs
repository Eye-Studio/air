import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, window } = await loadRayTransport('direct');
const { extend } = window.EngineAerialQuad;
const selector = window.EngineWgslModuleSelector;
const fn = (s, n) => selector.functionRange(s, n).text;
const params = { maxSpheres: 1, worldGeometry: true, primaryWater: false,
  primarySkyDeferred: false, pruneStageFunctions: false };
const input = (extra = {}) => manifest.buildRayPassWGSL(ray, 'atmosphere', { ...params, ...extra });
const source = input(), output = extend(source);
const main = fn(output, 'atmosphereMain');

test('source-only extension retains original integrator, sky, ABI and per-pixel effects', () => {
  assert.equal(input(), source);
  for (const n of ['applyProEffectsAtmos', 'integrateAtmosphereToResolvedSurface',
    'integrateAtmosphereSegment', 'getPrimarySkyColor', 'getSkyColorInternal', 'integrateClouds']) {
    assert.equal(fn(output, n), fn(source, n), n);
  }
  assert.deepEqual(output.match(/@group\([^\n]+/g), source.match(/@group\([^\n]+/g));
  assert.equal(output.slice(0, output.indexOf('fn applyProEffectsAtmos(')),
    source.slice(0, source.indexOf('fn applyProEffectsAtmos(')));
  let wrapper = fn(output, 'applyProEffectsAtmosLayer')
    .replace('fn applyProEffectsAtmosLayer(', 'fn applyProEffectsAtmos(')
    .replace(', atmosphereLayer: vec4f)', ')');
  const original = fn(source, 'applyProEffectsAtmos');
  const branch = original.slice(original.indexOf('    var atmosphereLayer:'),
    original.indexOf('    color = color *'));
  assert.equal(wrapper, original.replace(branch, ''));
  assert.match(main, /let staged = textureLoad\(fxTemp, pixel\);/);
  assert.match(main, /applyProEffectsAtmosLayer\(rd, hit, color, hit.t, true, atmosphereLayer\)/);
  assert.match(main, /textureStore\(fxColor, pixel, vec4f\(color, 1.0\)\)/);
  assert.doesNotMatch(main, /getPrimarySkyColor|integrateClouds|quantizeToF16/);
  const direct = manifest.buildRayPassWGSL(ray, 'direct', params);
  extend(source);
  assert.equal(manifest.buildRayPassWGSL(ray, 'direct', params), direct);
  const pruned = selector.selectStageModuleSource(output, 'atmosphereMain');
  assert.match(pruned, /fn applyProEffectsAtmosLayer\(/);
  assert.match(pruned, /var<workgroup> aerialQuadLayers/);
});

function synchronization(s) {
  assert.match(s, /@compute @workgroup_size\(8, 8\)/);
  assert.equal((s.match(/workgroupBarrier\(\);/g) || []).length, 2);
  const m = fn(s, 'atmosphereMain');
  const first = m.indexOf('  workgroupBarrier();');
  const last = m.lastIndexOf('  workgroupBarrier();');
  assert.ok(m.indexOf('return;') > last);
  for (const assignment of ['aerialQuadDepth[lane] = 0.0;',
    'aerialQuadNormal[lane] = vec3f(0.0);', 'aerialQuadEligible[lane] = 0u;',
    'aerialQuadLayers[quad] = vec4f(0.0);']) {
    assert.ok(m.indexOf(assignment) >= 0 && m.indexOf(assignment) < first, assignment);
  }
  assert.doesNotMatch(m, /\bactive\b/);
  assert.ok(m.indexOf('if (pixelActive)') < first);
  assert.equal(m.slice(0, first).match(/if \(pixelActive\)/g).length, 1);
  assert.ok(m.indexOf('if (!pixelActive) { return; }') > last);
  assert.match(m, /hit.t > 0.0\s*&& hit.isRing < 0.5 && u.atmosphereParams.z > 0.5 && !waterContains\(uCamPos\(\)\)/);
  assert.ok(m.indexOf('var ownLayer =') > first);
  assert.ok(m.indexOf('ownLayer = integrateAtmosphereToResolvedSurface') < last);
  assert.equal((m.match(/integrateAtmosphereToResolvedSurface\(/g) || []).length, 1);
  for (const [name, type, count] of [['Depth', 'f32', 64], ['Normal', 'vec3f', 64],
    ['Eligible', 'u32', 64], ['Layers', 'vec4f', 16]]) {
    assert.ok(s.includes(`var<workgroup> aerialQuad${name}: array<${type}, ${count}>;`));
  }
}

test('two unconditional barriers and initialized inactive lanes', () => {
  synchronization(output);
  for (const mutant of [output.replace('  workgroupBarrier();', '  if (pixelActive) { return; }'),
    output.replace('aerialQuadDepth[lane] = 0.0;', ''),
    output.replace('hit.t > 0.0', 'hit.t >= 0.0')]) {
    assert.throws(() => synchronization(mutant));
  }
  // Both barriers are at entry-body depth one, not inside a divergent branch.
  let depth = 0;
  for (const token of main.matchAll(/\{|\}|workgroupBarrier\(\)/g)) {
    if (token[0] === '{') depth++;
    else if (token[0] === '}') depth--;
    else assert.equal(depth, 1);
  }
});

test('fail closed on noncanonical, deferred, pruned, cooperative, collisions and source mutations', () => {
  for (const bad of [null, {}, '', input({ primarySkyDeferred: true }),
    input({ pruneStageFunctions: true }), input({ worldGeometry: false }), output,
    source + '\nfn applyProEffectsAtmosLayer() {}', source + '\n// atmosphereCooperative',
    source + ray.createRayEffectsAtmosEntryWGSL(),
    source.replace('maxDist: f32', 'maxDist: i32'),
    source.replace('let cloudLayer = integrateClouds', 'let cloudLayer = missingClouds'),
    source.replace('color = color + u.lightColor.xyz * glow;', 'color = color;'),
    source.replace('hit1.t > 0.0', 'hit1.t >= 0.0'),
    source.replace('atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit1.t);',
      'atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, atmosphereDist);')]) {
    assert.throws(() => extend(bad));
  }
  for (const cloudTransport of [false, true]) {
    for (const globalRelief of [false, true]) {
      for (const lineLighting of [undefined, false, true]) {
        assert.equal(typeof extend(input({ cloudTransport, globalRelief, lineLighting })), 'string');
      }
    }
  }
});

// Execute the generated WGSL gate and consumer dataflow as a tiny scalar JS
// subset. This is not GPU execution or a physical atmospheric-error oracle.
function decisions(shader, depths, normals, eligible) {
  const m = fn(shader, 'atmosphereMain');
  const gate = m.slice(m.indexOf('  var share ='), m.indexOf('  var ownLayer ='));
  const produce = m.slice(m.indexOf('  var ownLayer ='), m.lastIndexOf('  workgroupBarrier();'));
  const consume = m.slice(m.indexOf('  var atmosphereLayer ='), m.indexOf('  let staged ='));
  const js = text => text.replace(/\bvar\b/g, 'let').replace(/\blet (?=tolerance|member)/g, 'const ')
    .replace(/\b(\d+)u\b/g, '$1').replace(/lid\.([xy]) \/ 2/g, 'Math.floor(lid.$1 / 2)');
  const indices = m.slice(m.indexOf('  let lane ='), m.indexOf('  var hit:'));
  const choose = new Function('phase', 'lid', 'aerialQuadDepth', 'aerialQuadNormal', 'aerialQuadEligible',
    'aerialQuadLayers', 'ownLayers', 'integrateAtmosphereToResolvedSurface', 'aerialQuadRescaleLayer', 'vec4f', 'dot', 'min', 'max', 'abs', `
    ${js(indices)}
    const rd = lane, hit = {t: aerialQuadDepth[lane]};
    ${js(gate)}
    if (phase === 'produce') { ${js(produce)} return ownLayer; }
    const ownLayer = ownLayers[lane];
    ${js(consume)}
    return {share, layer: atmosphereLayer};`);
  const layers = Array(16).fill('poison');
  const allCalls = [], rescaleCalls = [];
  let ownLayers = [];
  const run = phase => depths.map((_, lane) => choose(phase, { x: lane % 8, y: Math.floor(lane / 8) },
    depths, normals, eligible, layers, ownLayers, (rd, t) => {
      allCalls.push([rd, t]); return `exact-${rd}`;
    }, (layer, ratio) => { rescaleCalls.push([lane, layer, ratio]); return layer; },
    () => 'zero', (a, b) => a.reduce((s, v, i) => s + v * b[i], 0), Math.min, Math.max, Math.abs));
  ownLayers = run('produce');
  const result = run('consume');
  return { result, calls: allCalls.filter(([lane]) => !result[lane].share),
    producerCalls: allCalls.filter(([lane]) => result[lane].share), rescaleCalls };
}

test('generated gate/consumer dataflow: 16 quads, thresholds, mixed and incomplete fallbacks', () => {
  const depths = Array(64).fill(100), normals = Array.from({ length: 64 }, () => [0, 0, 1]);
  const eligible = Array(64).fill(1);
  function check(shader = output) {
    const all = decisions(shader, depths, normals, eligible);
    assert.equal(all.calls.length, 0);
    assert.equal(all.producerCalls.length, 16);
    assert.equal(all.rescaleCalls.length, 64);
    for (let lane = 0; lane < 64; lane++) {
      assert.equal(all.result[lane].layer, `exact-${Math.floor(lane / 16) * 16 + Math.floor((lane % 8) / 2) * 2}`);
    }
    for (const [depth, normal, valid, shared] of [
      [101, [0, 0, 1], 1, true], [101.001, [0, 0, 1], 1, false],
      [100, [0, 0, 0.9999], 1, true], [100, [0, 0, 0.99989], 1, false],
      [100, [0, 0, 1], 0, false]]) {
      const d = [...depths], n = [...normals], e = [...eligible];
      d[1] = depth; n[1] = normal; e[1] = valid;
      const { result, calls, rescaleCalls } = decisions(shader, d, n, e);
      for (const lane of [0, 1, 8, 9]) {
        assert.equal(result[lane].share, shared);
        assert.equal(result[lane].layer, !e[lane] ? 'zero' : shared ? 'exact-0' : `exact-${lane}`);
      }
      assert.equal(calls.length, shared ? 0 : valid ? 4 : 3);
      for (const [rd, t] of calls) assert.equal(t, d[rd]);
      for (const [lane, , ratio] of rescaleCalls) {
        const leader = Math.floor(lane / 16) * 16 + Math.floor((lane % 8) / 2) * 2;
        assert.equal(ratio, d[lane] / d[leader]);
      }
      assert.equal(result[2].layer, 'exact-2');
    }
  }
  check();
  for (const [from, to] of [['>= 0.9999', '>= 0.9'], ['* 0.01', '* 0.1'],
    ['aerialQuadEligible[member] != 0u', 'true'],
    ['aerialQuadRescaleLayer(aerialQuadLayers[quad],', 'aerialQuadRescaleLayer(aerialQuadLayers[0],'],
    ['hit.t / aerialQuadDepth[leader]', '1.0'],
    ['ownLayer = integrateAtmosphereToResolvedSurface(rd, hit.t);',
      'ownLayer = integrateAtmosphereToResolvedSurface(leader, hit.t);'],
    ['aerialQuadLayers[quad] = ownLayer;', ''],
    ['(lid.y / 2u) * 16u', '(lid.y / 2u) * 8u']]) {
    const mutant = output.replace(main, main.replace(from, to));
    assert.notEqual(mutant, output, from);
    assert.throws(() => check(mutant), undefined, from);
  }
  // Absolute cap at long range and 1m floor at short range.
  for (const [leader, delta, expected] of [[10000, 2, true], [10000, 2.001, false],
    [0.1, 0.00999, true], [0.1, 0.0101, false]]) {
    const d = Array(64).fill(leader); d[1] += delta;
    assert.equal(decisions(output, d, normals, eligible).result[0].share, expected);
  }
  for (const width of [1, 3, 7, 8]) for (const height of [1, 3, 7, 8]) {
    const e = eligible.map((_, i) => Number(i % 8 < width && Math.floor(i / 8) < height));
    const { result } = decisions(output, depths, normals, e);
    for (let i = 0; i < 64; i++) {
      const x = (i % 8) & ~1, y = Math.floor(i / 8) & ~1;
      assert.equal(result[i].share, x + 1 < width && y + 1 < height);
    }
  }
});

function rescaler(shader) {
  const helper = fn(shader, 'aerialQuadRescaleLayer');
  const body = helper.slice(helper.indexOf('{') + 1, -1)
    .replace('vec4f(leaderLayer.rgb * ratio,', 'pack(leaderLayer, ratio,')
    .replace('vec4f(leaderLayer.rgb * (alpha / leaderLayer.a), alpha)',
      'pack(leaderLayer, alpha / leaderLayer.a, alpha)')
    .replaceAll('leaderLayer.a', 'leaderLayer[3]');
  const evaluate = new Function('leaderLayer', 'ratio', 'pack', 'clamp', 'exp', 'log', 'max', body);
  return (layer, ratio) => evaluate(layer, ratio,
    (v, scale, alpha) => [...v.slice(0, 3).map(c => c * scale), alpha],
    (v, lo, hi) => Math.min(hi, Math.max(lo, v)), Math.exp, Math.log, Math.max);
}

test('generated homogeneous-transfer helper: identity, thin limit and physical length oracle', () => {
  const check = shader => {
    const rescale = rescaler(shader);
    for (const alpha of [0, 1e-12, 1e-8, 1e-6, 1.001e-6, 0.01, 0.5, 0.99, 1]) {
      const layer = [0.2, 0.7, 2, alpha];
      assert.equal(rescale(layer, 1), layer, 'ratio-one exact identity');
    }
    for (const ratio of [0.99, 0.995, 1, 1.005, 1.01]) {
      const saturated = [0.2, 0.7, 2, 1];
      assert.equal(rescale(saturated, ratio), saturated, 'opaque transfer unchanged');
      for (const alpha of [0, 1e-12, 1e-8, 1e-6]) {
        const layer = [0.2, 0.7, 2, alpha];
        const expected = [...layer.slice(0, 3).map(c => c * ratio), alpha * ratio];
        assert.deepEqual(rescale(layer, ratio), ratio === 1 ? layer : expected);
      }
      // Independent Beer-Lambert solution: L=j/sigma*(1-exp(-sigma*d)).
      // Evaluate using expm1/log1p to avoid the candidate's thin-alpha cancellation.
      for (const opticalDepth of [1e-12, 1e-8, 1e-6, 1e-5, 0.01, 0.3, 2, 12]) {
        const alpha = -Math.expm1(-opticalDepth);
        const equilibrium = [0.2, 0.7, 2];
        const layer = [...equilibrium.map(c => c * alpha), alpha];
        const expectedAlpha = -Math.expm1(-opticalDepth * ratio);
        const expected = [...equilibrium.map(c => c * expectedAlpha), expectedAlpha];
        const actual = rescale(layer, ratio);
        for (let i = 0; i < 4; i++) {
          assert.ok(Number.isFinite(actual[i]) && actual[i] > 0);
          assert.ok(Math.abs(actual[i] - expected[i]) <= 2e-13,
            `tau=${opticalDepth} ratio=${ratio} channel=${i}`);
        }
        assert.ok(actual[3] >= 0 && actual[3] <= 1);
      }
    }
    const almostOpaque = rescale([0.2, 0.7, 2, 1 - 1e-12], 0.99);
    assert.ok(almostOpaque.every(Number.isFinite));
    assert.ok(almostOpaque[3] >= 0 && almostOpaque[3] <= 1);
  };
  check(output);
  for (const [from, to] of [
    ['if (ratio == 1.0) { return leaderLayer; }', ''],
    ['leaderLayer.a * ratio', 'leaderLayer.a'],
    ['log(max(1.0 - leaderLayer.a, 1e-8)) * ratio', 'log(max(1.0 - leaderLayer.a, 1e-8))'],
    ['alpha / leaderLayer.a', 'ratio'],
  ]) {
    const helper = fn(output, 'aerialQuadRescaleLayer');
    const mutant = output.replace(helper, helper.replace(from, to));
    assert.notEqual(mutant, output);
    assert.throws(() => check(mutant), undefined, from);
  }
});

test('optional Naga: unpruned and stage-pruned modules, clouds/line lighting on/off/default', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, () => {
  for (const cloudTransport of [false, true]) for (const globalRelief of [false, true]) {
    for (const lineLighting of [undefined, false, true]) {
      const full = extend(input({ cloudTransport, globalRelief, lineLighting }));
      for (const module of [full, selector.selectStageModuleSource(full, 'atmosphereMain')]) {
        const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
          input: module, encoding: 'utf8', timeout: 30000,
        });
        assert.equal(result.status, 0, `${result.error || ''}\n${result.stdout}\n${result.stderr}`);
      }
    }
  }
});
