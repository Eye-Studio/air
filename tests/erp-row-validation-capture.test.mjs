import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { reliefWrapCapture } from '../tools/relief-wrap-capture.mjs';
import { deferERPRowValidationSource, deferERPRowValidationCapture }
  from '../tools/erp-row-validation-capture.mjs';

const path = process.env.AIR_ERP_ROW_VALIDATION_CAPTURE
  || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const actual = (name, body) => test(name, {
  skip: !existsSync(path) && 'Original217 capture absent',
}, body);
const sha = value => createHash('sha256').update(value).digest('hex');
const decode = bytes => {
  const size = bytes.readUInt32LE(8);
  assert.equal(bytes.length, 16 + size + bytes.readUInt32LE(12));
  return { meta: JSON.parse(bytes.subarray(16, 16 + size)), payload: bytes.subarray(16 + size) };
};
const guard = '    if (!(all(row >= vec4f(-12000.0)) && all(row <= vec4f(10000.0)))) { return invalid; }';
const accumulation = '    validRows = validRows && all(row >= vec4f(-12000.0)) && all(row <= vec4f(10000.0));';
const dx = '  var dx = vec2f(1e30, -1e30);';
const east = '  let east = normalize(cross(vec3f(0.0, 1.0, 0.0), direction));';
function expectedBody(body) {
  for (const anchor of [guard, dx, east]) assert.equal(body.split(anchor).length, 2);
  return body.replace(dx, '  var validRows = true;\n' + dx)
    .replace(guard, accumulation).replace(east, '  if (!validRows) { return invalid; }\n' + east);
}
const shared = readFileSync(new URL('../shaders/webgpu/ray-relief-directional.js', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');
const originalBody = shared.match(/const HELPER = `\s*(fn parentERPDirectionalTrace[\s\S]*?)\n`;/)?.[1];
assert.ok(originalBody, 'Canonical production helper must exist');
const candidateBody = expectedBody(originalBody);

// Execute the actual four-row source, translating only its vector expressions.
function harness(body) {
  let code = body.slice(body.indexOf('  var '), body.indexOf(east));
  const replacements = [
    [/var /g, 'let '],
    ['vec2f(1e30, -1e30)', '[f(1e30), f(-1e30)]'],
    ['vec2f(1e30, -1e30)', '[f(1e30), f(-1e30)]'],
    ['vec4f(0.0)', '[0, 0, 0, 0]'],
    ['0u', '0'], ['4u', '4'], ['602u', '602'], ['0u', '0'],
    ['globalReliefPointVector(at)', 'load(at)'],
    [/all\(row >= vec4f\(-12000\.0\)\)/g, 'row.every(v => v >= -12000)'],
    [/all\(row <= vec4f\(10000\.0\)\)/g, 'row.every(v => v <= 10000)'],
    ['row.yzw - row.xyz', 'row.slice(1).map((v, i) => f(v - row[i]))'],
    ['row - previous', 'row.map((v, i) => f(v - previous[i]))'],
    [/\b(dx|dy)\.x/g, '$1[0]'], [/\b(dx|dy)\.y/g, '$1[1]'],
    [/\b(deltaX|delta)\.([xyzw])/g, (_, name, lane) => `${name}[${'xyzw'.indexOf(lane)}]`],
    [/\bmin\(/g, 'Math.min('], [/\bmax\(/g, 'Math.max('],
    [/vec2f\(/g, 'pair('], ['first.y', 'first[1]'], ['first.x', 'first[0]'],
  ];
  for (const [from, to] of replacements) code = code.replace(from, to);
  assert.doesNotMatch(code, /\b(?:vec[234]f|all|var)\b|\d+u\b/);
  const run = new Function('load', 'data', 'first', 'f', 'pair', 'invalid',
    code + '\nreturn { dx, dy, previous };');
  return rows => {
    const reads = [], data = 11, first = [31, 567];
    const load = at => {
      const row = (at - data - first[0]) / 602 - first[1];
      assert.ok(Number.isInteger(row) && row >= 0 && row < 4);
      assert.ok(at >= data && at + 3 < data + 602 * 602);
      reads.push(at);
      return rows[row].map(Math.fround);
    };
    const value = run(load, data, first, Math.fround, (a, b) => [a, b], [-1, 0]);
    return { value, reads };
  };
}
const beforeLoop = harness(originalBody), afterLoop = harness(candidateBody);

test('row-validation pins reject unknown and drifted sources before lookup', () => {
  for (const source of [null, '', originalBody, originalBody + '\n']) {
    assert.throws(() => deferERPRowValidationSource(source, () => assert.fail('Pin must reject first')),
      /Audited wrapped ERP source required/);
  }
});

test('invalid rows preserve the complete fallback for every row/lane and bounded extra reads', () => {
  for (const invalid of [NaN, Infinity, -Infinity, -12000.001, 10000.001, 3.4028235e38, -3.4028235e38]) {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const rows = Array.from({ length: 4 }, () => [0, 1, 2, 3]);
      rows[y][x] = invalid;
      const before = beforeLoop(rows), after = afterLoop(rows);
      assert.deepEqual(before.value, [-1, 0]);
      assert.deepEqual(after.value, before.value);
      assert.equal(before.reads.length, y + 1);
      assert.equal(after.reads.length, 4);
      assert.equal(new Set(after.reads).size, 4);
    }
  }
});

test('valid four-row f32 deltas and resulting derivative interval values are identical', () => {
  let seed = 0x217602;
  const random = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0; };
  const f = Math.fround;
  const product = (a, b) => {
    const values = a.flatMap(x => b.map(y => f(x * y)));
    return [Math.min(...values), Math.max(...values)];
  };
  const derivative = ({ dx, dy }) => {
    const longitude = product(dx.map(v => f(v * f(60 * f(57.29577951308232)))), [-0.0004, 0.0003]);
    const latitude = product([...dy].reverse().map(v => f(v * f(-60 * f(57.29577951308232)))), [-0.0002, 0.0001]);
    return [f(f(-0.04 - longitude[1]) - latitude[1]), f(f(0.05 - longitude[0]) - latitude[0])];
  };
  for (let i = 0; i < 4096; i++) {
    const rows = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () =>
      i === 0 ? -12000 : i === 1 ? 10000 : i === 2 ? -0 : f(-12000 + random() / 0xffffffff * 22000)));
    const before = beforeLoop(rows), after = afterLoop(rows);
    assert.deepEqual(after, before);
    assert.deepEqual(derivative(after.value), derivative(before.value));
  }
});

actual('Original217 candidate changes only Expand/Solar helper; all payload/layout stays wrapped-identical', async () => {
  const input = readFileSync(path), inputHash = sha(input);
  const { builder } = await loadRayTransport('specular');
  const range = builder.functionRange;
  const wrapped = reliefWrapCapture(input, range), baseline = decode(wrapped);
  const output = deferERPRowValidationCapture(input, range), candidate = decode(output);
  assert.equal(sha(input), inputHash, 'Original capture remains immutable');
  assert.deepEqual(candidate.payload, baseline.payload);
  assert.deepEqual(output.subarray(0, 8), wrapped.subarray(0, 8));
  assert.equal(output.readUInt32LE(12), wrapped.readUInt32LE(12));
  const pins = {
    specularExpand: '7e75943e8f7f1015dac3e8dcf34cf01cc97863774b86afec3aa8129970b4d09b',
    specularLighting: '1f254018f3d83ba7d7889ec84a19fb5601547137709a1f870d5cb753d61e36e0',
    specularSolarLighting: 'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad',
  };
  const changed = [];
  for (const [i, stage] of candidate.meta.manifest.stages.entries()) {
    const original = baseline.meta.manifest.stages[i];
    if (pins[stage.id]) assert.equal(sha(original.code), pins[stage.id]);
    if (stage.id === 'specularExpand' || stage.id === 'specularSolarLighting') {
      changed.push(stage.id);
      const before = range(original.code, 'parentERPDirectionalTrace');
      const after = range(stage.code, 'parentERPDirectionalTrace');
      assert.equal(before.text, originalBody);
      assert.equal(after.text, candidateBody);
      assert.equal(stage.code, deferERPRowValidationSource(original.code, range));
      assert.equal(stage.code.slice(0, after.start) + before.text + stage.code.slice(after.end), original.code);
      assert.throws(() => deferERPRowValidationSource(stage.code, range), /Audited wrapped ERP source/);
      assert.throws(() => deferERPRowValidationSource(original.code + '\n', range), /Audited wrapped ERP source/);
      assert.throws(() => deferERPRowValidationSource(original.code, (source, name) => ({
        ...range(source, name), text: before.text.replace(guard, guard + '\n' + guard),
      })), /source anchor changed/);
    } else {
      assert.equal(stage.code, original.code, `${stage.id} must remain wrapped-identical`);
    }
    stage.code = original.code;
  }
  assert.deepEqual(changed, ['specularExpand', 'specularSolarLighting']);
  assert.deepEqual(candidate.meta, baseline.meta, 'ABI, settings, dependencies and schedule unchanged');
  assert.throws(() => deferERPRowValidationCapture(wrapped, range), /Audited relief wrap source/);
  assert.throws(() => deferERPRowValidationCapture(output, range), /Audited relief wrap source/);
});
