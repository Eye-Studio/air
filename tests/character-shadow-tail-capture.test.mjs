import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, openSync, readSync, closeSync, readFileSync, writeFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { characterShadowFunctionRange, characterShadowTailSource, characterShadowTailCapture }
  from '../tools/character-shadow-tail-capture.mjs';
import { transformDryStageCapture } from '../tools/dry-specular-capture.mjs';

const capture = process.env.AIR_CHARACTER_SHADOW_CAPTURE
  || new URL('../.air-agents/sky-fusion-217-20261106.airspc', import.meta.url);
const actual = (name, body) => test(name, { skip: !existsSync(capture) && 'Published capture absent' }, body);
const sha = value => createHash('sha256').update(value).digest('hex');
const range = characterShadowFunctionRange();
function readExact(fd, buffer, position) {
  let done = 0;
  while (done < buffer.length) {
    const count = readSync(fd, buffer, done, buffer.length - done, position + done);
    assert.ok(count > 0, 'Complete captured metadata');
    done += count;
  }
}
let metadata;
function actualMetadata() {
  if (metadata) return metadata;
  const fd = openSync(capture, 'r');
  try {
    const header = Buffer.alloc(16);
    readExact(fd, header, 0);
    assert.equal(header.subarray(0, 8).toString(), 'AIRSPC01');
    const size = header.readUInt32LE(8);
    assert.ok(size > 0 && size <= 16 * 1024 * 1024);
    const json = Buffer.alloc(size);
    readExact(fd, json, 16);
    metadata = JSON.parse(json);
    const capturedSolar = metadata.manifest.stages.find(s => s.id === 'specularSolarLighting').code;
    assert.equal(sha(capturedSolar), '31c5ef501037f8d16059cd4586aaf2e2da3c90770fd9619f893aa6c794e1c3f7');
    return metadata;
  } finally { closeSync(fd); }
}
const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-character.js', import.meta.url), 'utf8'), context);
const solar = context.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();
const synthetic = {
  schemaVersion: 1, kind: 'single-frame-specular-capture', validationErrors: [],
  transport: { plan: { recordStride: 384 }, passGrouping: 'grouped' },
  manifest: { stages: ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose']
    .map(id => ({ id, entryPoint: 'specularMain', code: solar })) },
};
const payload = Buffer.from([0, 255, 13, 10, 0, 127, 128]);
function encode(meta, data = payload) {
  const json = Buffer.from(JSON.stringify(meta));
  const header = Buffer.alloc(16);
  header.write('AIRSPC01');
  header.writeUInt32LE(json.length, 8);
  header.writeUInt32LE(data.length, 12);
  return Buffer.concat([header, json, data]);
}
function decode(bytes) {
  const size = bytes.readUInt32LE(8);
  assert.equal(bytes.length, 16 + size + bytes.readUInt32LE(12));
  return { meta: JSON.parse(bytes.subarray(16, 16 + size)), payload: bytes.subarray(16 + size) };
}
const fn = (source, name) => range(source, name).text;
const prefixEnd = source => source.indexOf('  let capsuleCount = characterCapsuleCount();');

test('actual parser and pinned bodies: identical tail, query, mesh branches and complete source reversal', () => {
  const output = characterShadowTailSource(solar, range);
  const original = fn(solar, 'characterShadowHitDistance');
  const tail = original.slice(prefixEnd(original));
  const helper = fn(output, 'characterShadowFallbackDistance');
  assert.equal(helper.slice(helper.indexOf('{') + 2), tail);
  const closest = fn(output, 'characterShadowHitDistance');
  assert.equal(closest.slice(0, prefixEnd(original)), original.slice(0, prefixEnd(original)));
  assert.equal(closest.slice(prefixEnd(original)), '  return characterShadowFallbackDistance(ro, rd, maxDist);\n}');
  const blocked = fn(output, 'characterShadowBlocked');
  assert.equal(blocked.replace('return characterShadowFallbackDistance(', 'return characterShadowHitDistance('),
    fn(solar, 'characterShadowBlocked'));
  for (const name of ['characterBvhQuery', 'characterBvhHit']) assert.equal(fn(output, name), fn(solar, name));
  assert.equal(output.replace(closest + '\n\n' + helper, original)
    .replace(blocked, fn(solar, 'characterShadowBlocked')), solar);
  assert.doesNotMatch(helper, /characterBvh/);
});

actual('capture transform preserves every metadata field, pruned stage, header payload length and opaque payload', () => {
  const metadata = actualMetadata();
  const input = encode(metadata), saved = Buffer.from(input);
  const output = characterShadowTailCapture(input, range), result = decode(output);
  assert.deepEqual(input, saved);
  assert.deepEqual(result.payload, payload);
  assert.deepEqual(output.subarray(0, 8), input.subarray(0, 8));
  assert.equal(output.readUInt32LE(12), input.readUInt32LE(12));
  const changed = [];
  for (const [i, stage] of result.meta.manifest.stages.entries()) {
    const before = metadata.manifest.stages[i];
    if (stage.code !== before.code) changed.push(stage.id);
    assert.equal(stage.code, characterShadowTailSource(before.code, range));
    stage.code = before.code;
  }
  assert.deepEqual(changed, ['specularLighting', 'specularSolarLighting']);
  assert.deepEqual(result.meta, metadata);
});

actual('full actual capture: payload hash and input bytes remain unchanged', () => {
  const input = readFileSync(capture), before = sha(input);
  const result = characterShadowTailCapture(input, range);
  assert.equal(sha(decode(result).payload), sha(decode(input).payload));
  assert.equal(sha(input), before);
});

test('partial selector closures are unchanged, but reinjection, full function drift and bad ranges fail closed', () => {
  for (const source of ['fn unrelated() {}', fn(solar, 'characterShadowBlocked'), fn(solar, 'characterShadowHitDistance')]) {
    assert.equal(characterShadowTailSource(source, () => assert.fail('Pruned closure')), source);
  }
  for (const bad of [undefined, '', 42]) assert.throws(() => characterShadowTailSource(bad, range), /Stage source/);
  assert.throws(() => characterShadowTailSource(characterShadowTailSource(solar, range), range), /collision/);
  for (const name of ['characterShadowBlocked', 'characterShadowHitDistance', 'characterBvhQuery', 'characterBvhHit']) {
    const original = fn(solar, name);
    assert.throws(() => characterShadowTailSource(solar.replace(original, original.replace('{', '{ ')), range), /pin changed/);
  }
  assert.throws(() => characterShadowTailSource(solar + '\n' + fn(solar, 'characterShadowBlocked'), range), /count changed/);
  assert.throws(() => characterShadowTailSource(solar, (s, n) => ({ ...range(s, n), end: -1 })), /boundary changed/);
  assert.throws(() => characterShadowTailSource(solar, (s, n) => range(s, 'characterBvhHit')), /boundary changed/);
});

actual('capture rejects any source drift and reinjection', () => {
  const metadata = actualMetadata();
  for (let i = 0; i < 5; i++) {
    const meta = structuredClone(metadata);
    meta.manifest.stages[i].code += '\n';
    assert.throws(() => characterShadowTailCapture(encode(meta), range), /stage pin changed/);
  }
  assert.throws(() => characterShadowTailCapture(characterShadowTailCapture(encode(metadata), range), range), /stage pin changed/);
});

test('synthetic framing rejects unpinned source, altered schedule/layout, malformed framing and diagnostic inputs', () => {
  const input = encode(synthetic), saved = Buffer.from(input);
  const visits = [];
  const output = transformDryStageCapture(input, (code, id) => { visits.push(id); return code; });
  assert.deepEqual(input, saved);
  assert.deepEqual(output, input, 'Canonical synthetic framing round-trips without payload or metadata changes');
  assert.deepEqual(visits, synthetic.manifest.stages.map(s => s.id));
  assert.throws(() => characterShadowTailCapture(encode(synthetic), () => assert.fail('Stage pin first')), /stage pin changed/);
  for (const mutate of [m => { m.qaDiagnostic = true; }, m => { m.transport.plan.recordStride = 1024; },
    m => { m.manifest.stages.reverse(); }, m => { m.validationErrors.push('error'); }]) {
    const meta = structuredClone(synthetic); mutate(meta);
    assert.throws(() => characterShadowTailCapture(encode(meta), range), /Canonical dry capture/);
  }
  assert.throws(() => characterShadowTailCapture(Buffer.from('bad'), range), /framing/);
  assert.throws(() => characterShadowTailCapture(encode(synthetic).subarray(0, -1), range), /extent/);
});

// Execute actual wrapper bodies; only WGSL scalar syntax and the unchanged
// fallback tail are replaced. Mocked BVH/tail record traversal mode and args.
function harness(source) {
  const original = fn(solar, 'characterShadowHitDistance');
  const tail = original.slice(prefixEnd(original), -1);
  const body = name => {
    let text = fn(source, name);
    text = text.slice(text.indexOf('{') + 1, -1);
    if (name === 'characterShadowHitDistance' && text.includes(tail)) {
      text = text.replace(tail, '  return characterShadowFallbackDistance(ro, rd, maxDist);\n');
    }
    return text;
  };
  return (tag, w, result, blocked) => {
    const calls = [], ro = { x: 1 }, rd = { x: -1 }, maxDist = 1e20;
    const query = (...args) => { calls.push(['BVH', ...args]); return result; };
    const fallback = (...args) => { calls.push(['tail', ...args]); return result; };
    const u = { labMaterialParams: { z: tag, w } };
    const run = new Function('u', 'i32', 'characterBvhHit', 'characterBvhQuery', 'characterShadowFallbackDistance',
      'ro', 'rd', 'maxDist', `function characterShadowHitDistance(ro, rd, maxDist) {${body('characterShadowHitDistance')}}
      function characterShadowBlocked(ro, rd, maxDist) {${body('characterShadowBlocked')}}
      return ${blocked ? 'characterShadowBlocked' : 'characterShadowHitDistance'}(ro, rd, maxDist);`);
    const value = run(u, Math.trunc, (...a) => query(...a, false), query, fallback, ro, rd, maxDist);
    return { value, calls };
  };
}

test('translated original/candidate branches preserve closest/anyhit, args, NaN and tag-boundary semantics', () => {
  const before = harness(solar), after = harness(characterShadowTailSource(solar, range));
  let cases = 0;
  for (const tag of [-Infinity, -99, Math.fround(-0.50000006), -0.5, Math.fround(-0.49999997), -0, 0, 1, Infinity, NaN]) {
    for (const w of [-1, 0, 123.75, NaN]) for (const value of [-Infinity, -1, -0, 0, Number.MIN_VALUE, 1, Infinity, NaN]) {
      for (const blocked of [false, true]) {
        const a = before(tag, w, value, blocked), b = after(tag, w, value, blocked);
        assert.deepEqual(b, a);
        assert.equal(b.calls.length, 1);
        assert.equal(b.calls[0][0], tag < -0.5 ? 'BVH' : 'tail');
        if (tag < -0.5) assert.equal(b.calls[0].at(-1), blocked);
        assert.equal(b.value, blocked ? value > 0 : value);
        cases++;
      }
    }
  }
  assert.equal(cases, 640);
});

actual('CLI writes exclusively and never overwrites input or an existing destination', () => {
  const metadata = actualMetadata();
  const dir = mkdtempSync(join(tmpdir(), 'air-shadow-tail-'));
  const input = join(dir, 'input.airspc'), output = join(dir, 'output.airspc');
  const tool = new URL('../tools/character-shadow-tail-capture.mjs', import.meta.url);
  try {
    writeFileSync(input, encode(metadata), { flag: 'wx' });
    const run = (...args) => spawnSync(process.execPath, [fileURLToPath(tool), ...args], { encoding: 'utf8' });
    const first = run(input, output);
    assert.equal(first.status, 0, first.stderr);
    const saved = readFileSync(output);
    assert.equal(first.stdout.trim(), sha(saved));
    assert.notEqual(run(input, output).status, 0);
    assert.deepEqual(readFileSync(output), saved);
    assert.notEqual(run(input, input).status, 0);
    assert.deepEqual(readFileSync(input), encode(metadata));
  } finally {
    for (const path of [input, output]) { try { unlinkSync(path); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
    rmdirSync(dir);
  }
});
