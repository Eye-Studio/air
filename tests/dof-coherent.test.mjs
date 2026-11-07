import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { window: {} };
const load = file => vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${file}.js`, import.meta.url), 'utf8'), context);
for (const name of ['wgsl-module-selector', 'ray-finish-fast-entry', 'ray-dof-prefilter', 'ray-dof-reduce', 'ray-dof-disc-gather', 'ray-dof-area-gather']) load(name);
const ray = context.window.EngineShaderChunks.webgpuRay;
const defaults = ['createRayDofPrefilterWGSL', 'createRayDofLayerPrefilterWGSL', 'createRayDofReduceWGSL', 'createRayDofDiscGatherWGSL', 'createRayDofAreaGatherWGSL'];
const before = defaults.map(name => ray[name]());
load('ray-dof-coherent');
const prefilter = ray.createRayDofCoherentPrefilterWGSL(), reduce = ray.createRayDofCoherentReduceWGSL(), gather = ray.createRayDofCoherentGatherWGSL();
const fn = (s, name) => context.window.EngineWgslModuleSelector.functionRange(s, name).text;
const body = s => s.slice(s.indexOf('{') + 1, s.lastIndexOf('}')).replace(/\blet\b/g, 'const');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const quarter = new Function('xRaw', 'yRaw', 'radius', 'min', 'abs', 'sqrt', 'max', 'asin', 'clamp', body(fn(gather, 'areaQuarter')));
const areaQuarter = (x, y, r) => quarter(x, y, r, Math.min, Math.abs, Math.sqrt, Math.max, Math.asin, clamp);
const primitiveBody = new Function('x', 'y', 'radius', 'sign', 'areaQuarter', body(fn(gather, 'areaPrimitive')));
const primitive = (x, y, r) => primitiveBody(x, y, r, Math.sign, areaQuarter);
function areaWeight(x, y, fullRadius) {
  const r = Math.max(fullRadius / 2, .0001);
  if (Math.max(Math.abs(x) - .5, 0) ** 2 + Math.max(Math.abs(y) - .5, 0) ** 2 >= r * r) return 0;
  if (r <= .5 && x === 0 && y === 0) return 1;
  if ((Math.abs(x) + .5) ** 2 + (Math.abs(y) + .5) ** 2 <= r * r) return 1 / (Math.PI * r * r);
  const a = primitive(x + .5, y + .5, r) - primitive(x - .5, y + .5, r) - primitive(x + .5, y - .5, r) + primitive(x - .5, y - .5, r);
  return clamp(a, 0, 1) / (Math.PI * r * r);
}
// Independent midpoint integration of circle cross sections; not a GPU/F32 proof.
function numericWeight(x, y, fullRadius) {
  const radius = fullRadius / 2, n = 8192;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const px = x - .5 + (i + .5) / n;
    if (Math.abs(px) >= radius) continue;
    const height = Math.sqrt(radius * radius - px * px);
    area += Math.max(0, Math.min(y + .5, height) - Math.max(y - .5, -height)) / n;
  }
  return area / (Math.PI * radius * radius);
}
const coverage = radius => { const t = clamp(radius - .5, 0, 1); return t * t * (3 - 2 * t); };

test('coherent factories do not mutate default source and prefilter/reducer edits reverse exactly', () => {
  assert.deepEqual(defaults.map(name => ray[name]()), before);
  const reversed = prefilter.replace('var radii = vec2f(0.0);\n  var sourceRadii = vec4f(0.0);', 'var radii = vec2f(0.0);')
    .replace('var radiusOut: texture_storage_2d<rgba32float, write>', 'var radiusOut: texture_storage_2d<rgba16float, write>')
    .replace('sourceRadii[i] = select(radius, -radius, depth < frame.lens.y);\n    let coverage', 'let coverage')
    .replace('textureStore(radiusOut, vec2i(outputPixel), sourceRadii);', 'textureStore(radiusOut, vec2i(outputPixel), vec4f(radii, 0.0, 0.0));');
  assert.equal(reversed, before[1]);
  assert.equal(reduce.replace('var radii = vec4f(0.0);', 'var radii = vec2f(0.0);')
    .replace('var radiusOut: texture_storage_2d<rgba32float, write>', 'var radiusOut: texture_storage_2d<rgba16float, write>')
    .replace('abs(textureLoad(radiusIn, p, 0))', 'textureLoad(radiusIn, p, 0).xy')
    .replace('textureStore(radiusOut, pixel, radii);', 'textureStore(radiusOut, pixel, vec4f(radii, 0.0, 0.0));'), before[2]);
  assert.match(prefilter, /sourceRadii\[i\] = select\(radius, -radius, depth < frame.lens.y\)/);
  assert.match(reduce, /radii = max\(radii, abs\(textureLoad\(radiusIn, p, 0\)\)\)/);
});

test('four source phases, signs, energy factors and source rectangle reads stay explicit', () => {
  assert.match(gather, /var i = 0u; i < 4u/);
  assert.match(gather, /min\(abs\(radii\[i\]\), 32\.0\)/);
  assert.match(gather, /vec2u\(i & 1u, i >> 1u\)/);
  assert.match(gather, /vec2f\(f32\(x\), f32\(y\)\) \+ vec2f\(subpixel\) \* 0\.5 - 0\.25/);
  assert.match(gather, /min\(vec2u\(cell\) \* 2u \+ subpixel, frame.inputRect.zw - 1u\)/);
  assert.match(gather, /textureLoad\(sourceColor, vec2i\(frame.inputRect.xy \+ local\), 0\)\.rgb/);
  assert.match(gather, /vec4f\(color \* coverage, coverage\) \* \(0\.25 \* weight\)/);
  assert.match(gather, /if \(radii\[i\] < 0\.0\) \{ nearLayer \+= contribution; \} else \{ farLayer \+= contribution; \}/);
  assert.doesNotMatch(gather, /textureSample|sampler|DISC_COUNTS|traceScene/);
  assert.equal((gather.match(/texture_storage_2d<rgba16float, write>/g) || []).length, 2);
  for (let i = 0; i < 5; i++) assert.equal((gather.match(new RegExp(`@binding\\(${i}\\)`, 'g')) || []).length, 1);
  assert.match(gather, /size != \(frame.inputRect.zw \+ 1u\) \/ 2u/);
  assert.match(gather, /frame.outputRect.xy != vec2u\(0u\)/);
  assert.match(gather, /frame.inputRect.xy \+ frame.inputRect.zw > textureDimensions\(sourceColor\)/);
});

test('canonical circle helpers remain byte-identical and agree with an independent area integral', () => {
  for (const name of ['areaQuarter', 'areaPrimitive', 'areaDiscWeight']) assert.equal(fn(gather, name), fn(before[4], name));
  for (const [x, y, r] of [[.25, .25, .5], [.75, .25, 2], [1.25, -.25, 2], [2.75, 1.25, 8], [11.25, 3.25, 24], [16.25, .25, 32]]) {
    const value = areaWeight(x, y, r), oracle = numericWeight(x, y, r);
    assert.ok(Math.abs(value - oracle) < 0.0001, `${x},${y},${r}: ${value} vs ${oracle}`);
    assert.ok(Math.abs(value - areaWeight(-x, -y, r)) < 1e-12);
  }
});

test('individual lanes preserve separate radii and signs, mass and translation in the real-valued tree', () => {
  const records = [];
  for (let lane = 0; lane < 4; lane++) {
    const sx = (lane & 1) * .5 - .25, sy = (lane >> 1) * .5 - .25;
    for (const fullRadius of [2, 8, 24, 32]) {
      let mass = 0, cx = 0, cy = 0;
      for (let y = -18; y <= 18; y++) for (let x = -18; x <= 18; x++) {
        const w = .25 * coverage(fullRadius) * areaWeight(sx - x, sy - y, fullRadius);
        mass += w; cx += x * w; cy += y * w;
      }
      assert.ok(Math.abs(mass - .25) < 1e-10);
      // Cell-area rasterization need not reproduce the continuous centroid exactly.
      assert.ok(Math.abs(cx / mass - sx) <= .5 && Math.abs(cy / mass - sy) <= .5);
      records.push({ lane, fullRadius, mass, cx, cy });
    }
  }
  for (const a of records) {
    const reflected = records.find(b => b.lane === 3 - a.lane && b.fullRadius === a.fullRadius);
    assert.ok(Math.abs(a.cx + reflected.cx) < 1e-10 && Math.abs(a.cy + reflected.cy) < 1e-10);
  }
  // Mixed colors never share a radius in the specification: adding a blue lane
  // leaves the red lane's individual source-cell kernel unchanged.
  const red = areaWeight(-.25 - 1, -.25, 2) * .25;
  const blue = areaWeight(.25 - 1, -.25, 24) * .25;
  assert.notEqual(red, blue);
  assert.deepEqual([red, blue], [areaWeight(-1.25, -.25, 2) * .25, areaWeight(-.75, -.25, 24) * .25]);
});

test('recursive odd reduction maximum lookup covers every contributing base cell', () => {
  for (let size = 1; size <= 97; size++) {
    let values = Array.from({ length: size }, (_, i) => new Set([i])), stride = 1, span = 1;
    for (let level = 1; level <= 5 && values.length > 1; level++) {
      const old = values, n = old.length, d = Math.max(1, Math.floor(n / 2));
      values = Array.from({ length: d }, (_, j) => {
        const set = new Set();
        for (let i = 0; i < n; i++) if (Math.min((j + 1) * n, (i + 1) * d) > Math.max(j * n, i * d))
          for (const k of old[i]) set.add(k);
        return set;
      });
      span += (n % 2 ? 2 : 1) * stride; stride *= 2;
    }
    for (let receiver = 0; receiver < size; receiver++) {
      const first = Math.max(0, Math.floor((receiver - 17 - span + 1) / stride));
      const last = Math.min(values.length - 1, Math.floor((receiver + 17) / stride));
      const selected = new Set(); for (let i = first; i <= last; i++) for (const k of values[i]) selected.add(k);
      for (let k = Math.max(0, receiver - 17); k <= Math.min(size - 1, receiver + 17); k++) assert.ok(selected.has(k));
    }
  }
  assert.match(gather, /pixel\) - vec2f\(17\.0\) - vec2f\(span\) \+ 1\.0/);
  assert.match(gather, /let maximum = localMaximum\(gid.xy, size\)/);
  assert.match(gather, /ceil\(maximum \* 0\.5 \+ 0\.75\)/);
});

test('empty-tile and cell disk rejects preserve every potentially contributing source lane', () => {
  assert.match(gather, /if \(maximum < 0\.5\) \{\s*textureStore\(nearOut, vec2i\(gid.xy\), vec4f\(0\.0\)\);\s*textureStore\(farOut, vec2i\(gid.xy\), vec4f\(0\.0\)\);\s*return;/);
  assert.match(gather, /let cellRadius = min\(maximumRadius\(radii\), 32\.0\)/);
  assert.match(gather, /let closest = max\(abs\(vec2f\(f32\(x\), f32\(y\)\)\) - 0\.75, vec2f\(0\.0\)\)/);
  assert.match(gather, /cellRadius < 0\.5 \|\| dot\(closest, closest\) >= cellRadius \* cellRadius \* 0\.25/);
  assert.ok(gather.indexOf('let closest =') < gather.indexOf('for (var i = 0u; i < 4u; i++)'));
  for (const r of [.5, Math.fround(.5002), 1, 2, 2.828125, 2.830078125, 8, 24, 32]) {
    for (let y = -18; y <= 18; y++) for (let x = -18; x <= 18; x++) {
      const closest2 = Math.max(Math.abs(x) - .75, 0) ** 2 + Math.max(Math.abs(y) - .75, 0) ** 2;
      for (let lane = 0; lane < 4; lane++) {
        const dx = x + (lane & 1) * .5 - .25, dy = y + (lane >> 1) * .5 - .25;
        const laneClosest2 = Math.max(Math.abs(dx) - .5, 0) ** 2 + Math.max(Math.abs(dy) - .5, 0) ** 2;
        // The .75 bound combines .25 source phase with .5 receiver extent.
        // Tangency has zero area; a rejected cell must reject all four discs.
        assert.ok(closest2 <= laneClosest2);
        if (closest2 >= r * r * .25) assert.equal(areaWeight(dx, dy, r), 0);
      }
    }
  }
  assert.equal(coverage(.5), 0);
  assert.ok(coverage(Math.fround(.5002)) > 0);
});

test('strict source seams reject upstream drift including the radius storage format', () => {
  for (const [factory, coherent, token] of [
    ['createRayDofLayerPrefilterWGSL', 'createRayDofCoherentPrefilterWGSL', 'var radii = vec2f(0.0);'],
    ['createRayDofReduceWGSL', 'createRayDofCoherentReduceWGSL', 'textureLoad(radiusIn, p, 0).xy'],
    ['createRayDofLayerPrefilterWGSL', 'createRayDofCoherentPrefilterWGSL', 'var radiusOut: texture_storage_2d<rgba16float, write>'],
    ['createRayDofReduceWGSL', 'createRayDofCoherentReduceWGSL', 'var radiusOut: texture_storage_2d<rgba16float, write>'],
    ['createRayDofAreaGatherWGSL', 'createRayDofCoherentGatherWGSL', 'fn areaQuarter('],
  ]) {
    const original = ray[factory];
    try { ray[factory] = () => original().replace(token, 'changed'); assert.throws(() => ray[coherent](), /seam|missing/); }
    finally { ray[factory] = original; }
  }
});

test('RGBA32 signed radii preserve .5002 positive coverage without half-radius quantization', () => {
  for (const source of [prefilter, reduce]) {
    assert.equal((source.match(/var radiusOut: texture_storage_2d<rgba32float, write>/g) || []).length, 1);
    assert.doesNotMatch(source, /var radiusOut: texture_storage_2d<rgba16float/);
  }
  assert.match(gather, /let radii = textureLoad\(radiusIn, cell, 0\)/);
  assert.doesNotMatch(gather, /sourceDepth|thinLensCocRadius|pack2x16float|unpack2x16float/);
  assert.match(gather, /let coverage = smoothstep\(0\.5, 1\.5, radius\)/);
  const radius = Math.fround(.5002);
  const stored = new Float32Array([radius, -radius, 2, -24]);
  for (const signed of stored.subarray(0, 2)) {
    assert.equal(Math.abs(signed), radius);
    const recovered = Math.min(Math.abs(signed), 32);
    assert.ok(coverage(recovered) > 0);
    assert.equal(coverage(recovered), coverage(radius));
    assert.ok(.25 * areaWeight(.25, .25, recovered) * 8 * coverage(recovered) > 2 ** -24);
  }
  // Historical negative control: binary16 rounds this radius to .5, erasing
  // coverage before any output conversion. RGBA32 avoids that mechanism.
  assert.ok(radius - .5 < .50048828125 - radius);
  assert.equal(coverage(.5), 0);
});

test('final half-float layer outputs still cannot preserve every positive subnormal contribution', () => {
  assert.equal((gather.match(/texture_storage_2d<rgba16float, write>/g) || []).length, 2);
  const radius = Math.fround(.50001);
  const alpha = .25 * areaWeight(.25, .25, radius) * coverage(radius);
  assert.ok(radius > .5 && alpha > 0);
  // Binary16's smallest subnormal is 2^-24. This alpha lies below its
  // nearest-rounding midpoint, so a legal final store can become zero even
  // though the F32 radius and pre-store contribution remain positive.
  assert.ok(alpha < 2 ** -25);
  assert.ok(1024 * alpha > 2 ** -24);
  // HDR RGB may survive while alpha does not; no exact post-store energy or
  // tiny-alpha/composite fidelity is certified by the real-valued oracle.
});
