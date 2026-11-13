import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRocketEvidence } from './helpers/rocket-evidence-cas.mjs';
import { parentCacheFixture, parentCacheShader, checkParentCache } from '../tools/parent-local-cache-probe.mjs';

const evidence = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/', import.meta.url), []);
const load = name => evidence.blob(evidence.archive.cases.attribution.files['probe/' + name]);
const field = load('global-relief.bin');
const fixture = parentCacheFixture(field);
const selector = readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8');

test('actual grid requests retain both grids and every valid rectangle corner', () => {
  assert.equal(fixture.cases.length, 4104); assert.equal(fixture.input.length, 4104 * 16);
  for (const name of ['coarse', 'fine']) {
    const rows = fixture.cases.filter(c => c.name === name); assert.equal(rows.length, 2052);
    assert.equal(new Set(rows.map(c => `${c.x}/${c.y}`)).size, rows.length);
    assert.ok(rows.some(c => c.x === c.width - 4 && c.y === c.height - 4));
    assert.ok(rows.every(c => c.x >= 0 && c.y >= 0 && c.x + 3 < c.width && c.y + 3 < c.height));
  }
  const bad = Buffer.from(field); bad[60] ^= 1; assert.throws(() => parentCacheFixture(bad));
});

test('cache comparison rejects zero, unwritten, corrupt and finite-but-different results', () => {
  const f = { cases: [{ name: 'coarse' }, { name: 'fine' }] }, bytes = Buffer.alloc(128);
  for (let i = 0; i < 2; i++) for (const offset of [0, 32])
    [0, 0, 0, 0, 1, 1, 1, i + 1].forEach((v, k) => bytes.writeFloatLE(v, i * 64 + offset + k * 4));
  assert.equal(checkParentCache(f, bytes).bitExact, true);
  assert.throws(() => checkParentCache(f, Buffer.alloc(128)));
  for (const [offset, value] of [[32, .1], [56, 0], [60, 0], [4, NaN]]) {
    const bad = Buffer.from(bytes); bad.writeFloatLE(value, offset);
    assert.throws(() => checkParentCache(f, bad));
  }
});

test('actual grid comparison WGSL compiles through Naga without adding storage buffers', t => {
  const code = parentCacheShader(load('budget-candidate-atmosphere.wgsl').toString(), selector, fixture.cases.length);
  assert.deepEqual([...code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m => `${m[1]}:${m[2]}`).sort(),
    ['0:18', '1:0', '1:1', '2:0', '2:1']);
  const validator = process.env.AIR_WGSL_VALIDATOR ?? fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
  if (!existsSync(validator)) { t.skip('Validator unavailable'); return; }
  const result = spawnSync(validator, [], { input: code, encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
