import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { reliefWrapCapture } from '../tools/relief-wrap-capture.mjs';
import { reliefColumnReuseSource, reliefColumnReuseCapture }
  from '../tools/relief-column-reuse-capture.mjs';

const path = process.env.AIR_RELIEF_COLUMN_REUSE_CAPTURE
  || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const sha = value => createHash('sha256').update(value).digest('hex');
const { builder, ray } = await loadRayTransport('specular');
const range = builder.functionRange;
const shared = ray.createGlobalReliefWGSL();
const decode = bytes => {
  const size = bytes.readUInt32LE(8);
  assert.equal(bytes.length, 16 + size + bytes.readUInt32LE(12));
  return { meta: JSON.parse(bytes.subarray(16, 16 + size)), payload: bytes.subarray(16 + size) };
};
const expectedCoarse = body => body.replace(
  '  let rowA =', '  let column0 = globalReliefWrapX(ix, width);\n'
    + '  let column1 = globalReliefWrapX(ix + 1, width);\n  let rowA =')
  .replace('globalReliefTexel(ix, iy, width, height)', 'globalReliefWrappedTexel(column0, iy, width, height)')
  .replace('globalReliefTexel(ix + 1, iy, width, height)', 'globalReliefWrappedTexel(column1, iy, width, height)')
  .replace('globalReliefTexel(ix, min(height - 1, iy + 1), width, height)',
    'globalReliefWrappedTexel(column0, min(height - 1, iy + 1), width, height)')
  .replace('globalReliefTexel(ix + 1, min(height - 1, iy + 1), width, height)',
    'globalReliefWrappedTexel(column1, min(height - 1, iy + 1), width, height)');

test('column reuse rejects unpinned sources before function lookup', () => {
  for (const source of [null, '', shared, shared + '\n']) {
    assert.throws(() => reliefColumnReuseSource(source, () => assert.fail('Pin must reject first')),
      /Audited wrapped column source required/);
  }
});

let captured;
test('actual Original217 surgical changes preserve payload, metadata and all other source bytes', {
  skip: !existsSync(path) && 'Original217 capture absent',
}, () => {
  const input = readFileSync(path), inputHash = sha(input);
  const wrapped = reliefWrapCapture(input, range), baseline = decode(wrapped);
  const output = reliefColumnReuseCapture(input, range), candidate = decode(output);
  assert.equal(sha(input), inputHash);
  assert.deepEqual(candidate.payload, baseline.payload);
  assert.deepEqual(output.subarray(0, 8), wrapped.subarray(0, 8));
  assert.equal(output.readUInt32LE(12), wrapped.readUInt32LE(12));
  const changed = [];
  for (const [i, stage] of candidate.meta.manifest.stages.entries()) {
    const original = baseline.meta.manifest.stages[i];
    if (['specularExpand', 'specularLighting', 'specularSolarLighting'].includes(stage.id)) {
      changed.push(stage.id);
      const before = range(original.code, 'globalReliefCoarseHeight');
      const after = range(stage.code, 'globalReliefCoarseHeight');
      const texel = range(original.code, 'globalReliefTexel').text;
      const helper = range(stage.code, 'globalReliefWrappedTexel').text;
      assert.equal(helper, texel.replace('fn globalReliefTexel(', 'fn globalReliefWrappedTexel(')
        .replace('globalReliefWrapX(cx, width)', 'cx'));
      assert.equal(after.text, expectedCoarse(before.text));
      assert.equal(before.text, range(shared, 'globalReliefCoarseHeight').text);
      assert.equal(after.text.split('  let column0')[0], before.text.split('  let rowA')[0], 'Pole paths unchanged');
      assert.equal((after.text.match(/globalReliefWrapX\(/g) || []).length, 2);
      assert.equal((after.text.match(/globalReliefWrappedTexel\(/g) || []).length, 4);
      const restored = stage.code.replace(texel + '\n\n' + helper, texel).replace(after.text, before.text);
      assert.equal(restored, original.code, 'Only added helper and nonpolar calls change');
      assert.equal(stage.code, reliefColumnReuseSource(original.code, range));
      assert.throws(() => reliefColumnReuseSource(stage.code, range), /Audited wrapped column source/);
      assert.throws(() => reliefColumnReuseSource(original.code + '\n', range), /Audited wrapped column source/);
      assert.throws(() => reliefColumnReuseSource(original.code, (code, name) => {
        const fn = range(code, name);
        return { ...fn, text: fn.text.replace('globalReliefWrapX(cx, width)', 'cx') };
      }), /source anchor changed/);
      if (!captured) captured = { original: original.code, candidate: stage.code };
    } else assert.equal(stage.code, original.code);
    stage.code = original.code;
  }
  assert.deepEqual(changed, ['specularExpand', 'specularLighting', 'specularSolarLighting']);
  assert.deepEqual(candidate.meta, baseline.meta, 'ABI/settings/dependencies/schedule unchanged');
  assert.throws(() => reliefColumnReuseCapture(wrapped, range), /Audited relief wrap source/);
  assert.throws(() => reliefColumnReuseCapture(output, range), /Audited relief wrap source/);
});

// Translate only the actual integer helpers; retain their address parentheses/order.
function integerHarness(source, prewrapped) {
  const names = ['globalReliefIndexOk', 'globalReliefReadElev', 'globalReliefWrapX',
    prewrapped ? 'globalReliefWrappedTexel' : 'globalReliefTexel'];
  let code = names.map(name => range(source, name).text).join('\n');
  code = code.replace(/fn (\w+)\(([^)]*)\) -> (?:bool|f32|i32)/g,
    (_, name, args) => `function ${name}(${args.replace(/: i32/g, '')})`)
    .replace(/\bu32\(idx\)/g, '(idx >>> 0)')
    .replaceAll('arrayLength(&globalRelief)', 'available')
    .replaceAll('globalRelief[idx]', 'load(idx)')
    .replaceAll('GLOBAL_RELIEF_HDR', '16')
    .replaceAll('clamp(cy, 0, height - 1)', 'Math.min(Math.max(cy, 0), height - 1)');
  assert.doesNotMatch(code, /\bfn\b|arrayLength|: i32|->/);
  return new Function('available', 'load', code + '\nreturn { wrap: globalReliefWrapX, texel: '
    + (prewrapped ? 'globalReliefWrappedTexel' : 'globalReliefTexel') + ' };');
}

test('actual integer helpers preserve address/read order at seams, extremes and valid header dimensions', {
  skip: !existsSync(path) && 'Original217 capture absent',
}, () => {
  assert.ok(captured, 'Actual source test must have run');
  const oldFactory = integerHarness(captured.original, false);
  const newFactory = integerHarness(captured.candidate, true);
  let seed = 0x217602;
  const random = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0; };
  const dimensions = [[2, 2], [4320, 2160], [4320, 2], [2, 2160], [3, 3], [602, 602]];
  for (let i = 0; i < 256; i++) dimensions.push([2 + random() % 4319, 2 + random() % 2159]);
  for (const [width, height] of dimensions) {
    const xs = [-2147483648, -2147483647, -2 * width, -width - 1, -width, -1,
      0, 1, width - 1, width, 2 * width - 1, 2 * width, 2147483646, 2147483647, random() | 0];
    for (const ix of xs) for (const iy of [-2147483648, -1, 0, height - 1, height, 2147483647]) {
      const nextX = (ix + 1) | 0, nextY = Math.min(height - 1, (iy + 1) | 0);
      for (const available of [0, 15, 16, 17, 16 + width * height - 1, 16 + width * height]) {
        const oldReads = [], newReads = [];
        const old = oldFactory(available, at => { oldReads.push(at); return at; });
        const next = newFactory(available, at => { newReads.push(at); return at; });
        const columns = [next.wrap(ix, width), next.wrap(nextX, width)];
        assert.ok(columns.every(x => x >= 0 && x < width));
        const before = [], after = [];
        for (const [x, y, col] of [[ix, iy, columns[0]], [nextX, iy, columns[1]],
          [ix, nextY, columns[0]], [nextX, nextY, columns[1]]]) {
          const address = (16 + Math.min(Math.max(y, 0), height - 1) * width) + next.wrap(x, width);
          assert.ok(Number.isSafeInteger(address) && address >= 16 && address <= 2147483647);
          before.push(old.texel(x, y, width, height));
          after.push(next.texel(col, y, width, height));
        }
        assert.deepEqual(after, before);
        assert.deepEqual(newReads, oldReads);
        assert.ok(newReads.every(at => at >= 0 && at < available));
      }
    }
  }
});
