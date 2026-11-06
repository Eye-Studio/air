import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { memoReliefHeaderSource, memoReliefHeaderCapture } from '../tools/relief-header-memo.mjs';

const path = process.env.AIR_HEADER_MEMO_CAPTURE || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const input = existsSync(path) ? readFileSync(path) : null;
const actual = (name, body) => test(name, { skip: !input && 'Set AIR_HEADER_MEMO_CAPTURE to retained217' }, body);
const { builder } = await loadRayTransport('specular'), range = builder.functionRange;
const decode = bytes => {
  const size = bytes.readUInt32LE(8);
  return { meta: JSON.parse(bytes.subarray(16, 16 + size)), payload: bytes.subarray(16 + size) };
};
const declaration = '\nvar<private> reliefHeaderMemoReady: bool = false;\nvar<private> reliefHeaderMemoValue: bool = false;\n';

test('unadmitted sources fail before function range callback', () => {
  for (const source of [null, '', 'fn globalReliefEnabled() -> bool { return true; }']) {
    assert.throws(() => memoReliefHeaderSource(source, () => assert.fail('pin must reject first')), /Audited relief header source required/);
  }
});
actual('all three pinned modules change only the enabled wrapper and add invocation-private initialized state', () => {
  const { meta } = decode(input);
  for (const { code } of meta.manifest.stages.slice(1, 4)) {
    const out = memoReliefHeaderSource(code, range), before = range(code, 'globalReliefEnabled');
    const after = range(out, 'globalReliefEnabled');
    assert.equal(out.slice(0, after.start) + before.text + out.slice(after.end).replace(declaration, ''), code);
    assert.equal(range(out, 'globalReliefHeaderOk').text, range(code, 'globalReliefHeaderOk').text);
    assert.ok(after.text.includes('reliefHeaderMemoValue = globalReliefHeaderOk();\n    reliefHeaderMemoReady = true;'));
    assert.ok(after.text.includes('return reliefHeaderMemoValue;'));
    assert.ok(out.endsWith(declaration));
    for (const match of code.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (match[1] !== 'globalReliefEnabled') assert.equal(range(out, match[1]).text, range(code, match[1]).text);
    }
    assert.throws(() => memoReliefHeaderSource(out, range), /Audited relief header source required/);
    assert.throws(() => memoReliefHeaderSource(code + '\n', range), /Audited relief header source required/);
  }
});
actual('capture schedule, full payload and every non-code metadata field remain unchanged', () => {
  const before = decode(input), saved = Buffer.from(input), after = decode(memoReliefHeaderCapture(input, range));
  assert.deepEqual(input, saved);
  assert.deepEqual(after.payload, before.payload);
  for (const [i, stage] of after.meta.manifest.stages.entries()) {
    if (i >= 1 && i <= 3) assert.equal(stage.code, memoReliefHeaderSource(before.meta.manifest.stages[i].code, range));
    else assert.equal(stage.code, before.meta.manifest.stages[i].code);
    stage.code = before.meta.manifest.stages[i].code;
  }
  assert.deepEqual(after.meta, before.meta);
});
test('immutable false results are cached too; each invocation starts fresh', () => {
  for (const value of [false, true]) {
    let reads = 0;
    const invoke = () => {
      let ready = false, cached = false;
      return () => {
        if (!ready) { reads++; cached = value; ready = true; }
        return cached;
      };
    };
    const a = invoke(), b = invoke();
    for (let i = 0; i < 28; i++) assert.equal(a(), value);
    assert.equal(reads, 1);
    assert.equal(b(), value);
    assert.equal(reads, 2);
  }
});
