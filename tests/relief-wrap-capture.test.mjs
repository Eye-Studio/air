import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { reliefWrapSource, reliefWrapCapture, RELIEF_WRAP_FAST_PATH }
  from '../tools/relief-wrap-capture.mjs';

const MIN = -2147483648, MAX = 2147483647;
const path = process.env.AIR_RELIEF_WRAP_CAPTURE
  || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const actual = (name, body) => test(name, {
  skip: !existsSync(path) && 'Original217 capture absent',
}, body);
const decode = bytes => {
  const size = bytes.readUInt32LE(8);
  return { meta: JSON.parse(bytes.subarray(16, 16 + size)), payload: bytes.subarray(16 + size) };
};
const checked = value => {
  assert.ok(value >= BigInt(MIN) && value <= BigInt(MAX), `i32 overflow: ${value}`);
  return Number(value);
};
const sub = (a, b) => checked(BigInt(a) - BigInt(b));
const add = (a, b) => checked(BigInt(a) + BigInt(b));
const neg = a => checked(-BigInt(a));
// Evaluate the exported WGSL prefix, checking every admitted arithmetic operation.
const prefix = new Function('cx', 'width', 'fallback', 'sub', 'add', 'neg',
  RELIEF_WRAP_FAST_PATH.replaceAll('cx - width', 'sub(cx, width)')
    .replaceAll('cx + width', 'add(cx, width)').replaceAll('-width', 'neg(width)')
  + '\nreturn fallback(cx, width);');
const oracle = (cx, width) => {
  const w = BigInt(width), remainder = BigInt(cx) % w;
  return Number(remainder < 0n ? remainder + w : remainder);
};
const original = (cx, width) => cx < 0
  ? width - 1 - ((-1 - cx) % width) : cx % width;

test('shared generated WGSL retains measured guard and original seam fallback', () => {
  const scope = { window: { EngineShaderChunks: {} } };
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8'), scope);
  const wgsl = scope.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
  const body = wgsl.match(/fn globalReliefWrapX\(cx: i32, width: i32\) -> i32 \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(body);
  const normalize = text => text.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, '');
  assert.equal(normalize(body), normalize(RELIEF_WRAP_FAST_PATH + `
    if (cx < 0) { return width - 1 - ((-1 - cx) % width); }
    return cx % width;
  `));
});
const verify = (cx, width) => {
  const expected = oracle(cx, width);
  assert.equal(original(cx, width), expected, `original ${cx}/${width}`);
  assert.equal(prefix(cx, width, original, sub, add, neg), expected, `candidate ${cx}/${width}`);
};

test('exported prefix is the one exact integer fast path, without tuning knobs', () => {
  assert.equal(RELIEF_WRAP_FAST_PATH.replace(/\s+/g, ''), `
    if(width>0){if(cx>=0){if(cx<width){return cx;}
    let next=cx-width;if(next<width){return next;}}
    else if(cx>=-width){return cx+width;}}
  `.replace(/\s+/g, ''));
});

test('i32 extrema, width 1/MAX, and all fast-path seams match exact wrap', () => {
  for (const width of [1, 2, 3, 7, 256, 65535, 1073741823, 1073741824, MAX - 1, MAX]) {
    const cases = new Set([MIN, MIN + 1, MAX - 1, MAX, -1, 0, 1]);
    for (const seam of [-width, 0, width, 2 * width]) {
      for (const delta of [-1, 0, 1]) {
        const cx = seam + delta;
        if (cx >= MIN && cx <= MAX) cases.add(cx);
      }
    }
    for (const cx of cases) verify(cx, width);
  }
});

test('100000 deterministic wide-i32/positive-width pairs preserve exact identity', () => {
  let seed = 0x6a09e667;
  const random = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return seed >>> 0;
  };
  for (let i = 0; i < 100000; i++) verify(random() | 0, random() % MAX + 1);
});

test('zero and negative widths reach original fallback without fast arithmetic', () => {
  for (const width of [0, -1, -2, MIN]) {
    for (const cx of [MIN, -1, 0, 1, MAX]) {
      let calls = 0;
      const forbidden = () => assert.fail('Nonpositive width must not evaluate fast-path arithmetic');
      const fallback = (x, w) => { calls++; assert.equal(x, cx); assert.equal(w, width); return 'original'; };
      assert.equal(prefix(cx, width, fallback, forbidden, forbidden, forbidden), 'original');
      assert.equal(calls, 1);
    }
  }
});

test('unknown and mutated sources fail pins before function lookup', () => {
  for (const source of [null, '', 'fn globalReliefWrapX(cx: i32, width: i32) -> i32 { return cx; }']) {
    assert.throws(() => reliefWrapSource(source, () => assert.fail('Pin must reject first')),
      /Audited relief wrap source required/);
  }
});

actual('all three pinned sources change only wrap function and retain exact original fallback', async () => {
  const input = readFileSync(path), { builder } = await loadRayTransport('specular');
  const range = builder.functionRange;
  for (const stage of decode(input).meta.manifest.stages.slice(1, 4)) {
    const source = stage.code, before = range(source, 'globalReliefWrapX');
    const output = reliefWrapSource(source, range), after = range(output, 'globalReliefWrapX');
    const anchor = 'fn globalReliefWrapX(cx: i32, width: i32) -> i32 {';
    assert.equal(after.text, anchor + RELIEF_WRAP_FAST_PATH + before.text.slice(anchor.length));
    assert.equal(output.slice(0, after.start) + before.text + output.slice(after.end), source);
    assert.match(before.text, /width - 1 - \(\(-1 - cx\) % width\)/);
    assert.match(before.text, /return cx % width;/);
    assert.throws(() => reliefWrapSource(output, range), /Audited relief wrap source/);
    assert.throws(() => reliefWrapSource(source + '\n', range), /Audited relief wrap source/);
    assert.throws(() => reliefWrapSource(source, () => ({ ...before, text: 'changed boundary' })),
      /function boundary changed/);
  }
});

actual('capture keeps payload, settings, schedule and all metadata except three source bodies', async () => {
  const input = readFileSync(path), saved = Buffer.from(input), before = decode(input);
  const { builder } = await loadRayTransport('specular');
  const output = reliefWrapCapture(input, builder.functionRange), after = decode(output);
  assert.deepEqual(input, saved, 'Input capture must not be mutated');
  assert.deepEqual(after.payload, before.payload);
  assert.deepEqual(output.subarray(0, 8), input.subarray(0, 8));
  assert.equal(output.readUInt32LE(12), input.readUInt32LE(12));
  const changed = [];
  for (const [i, stage] of after.meta.manifest.stages.entries()) {
    const originalStage = before.meta.manifest.stages[i];
    if (stage.code !== originalStage.code) {
      changed.push(stage.id);
      assert.equal(stage.code, reliefWrapSource(originalStage.code, builder.functionRange));
    }
    stage.code = originalStage.code;
  }
  assert.deepEqual(changed, ['specularExpand', 'specularLighting', 'specularSolarLighting']);
  assert.deepEqual(after.meta, before.meta);
  assert.throws(() => reliefWrapCapture(output, builder.functionRange), /Audited relief wrap source/);
});
