import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { buildFineParentNestedFixture, stageFineParentNestedQA, nestedExpectation,
  checkNestedResults } from '../tools/stage-fine-parent-nested-qa.mjs';
import { assertFineParentTraceTrailer } from '../engine/terrain/fine-parent-trace-admission.mjs';

const built = await buildFineParentNestedFixture();
const floats = b => Float32Array.from({ length: b.length / 4 }, (_, i) => b.readFloatLE(i * 4));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('actual owned fine plus v3/v4 packets preserve payload bits under relocation', () => {
  assert.deepEqual(built.fixture.scenarios.map(s => s.version), [3, 3, 4, 4]);
  assert.match(built.fixture.scope, /SYNTHETIC/);
  for (const s of built.fixture.scenarios) {
    const a = floats(built.files[s.name + '-canonical.bin']), b = floats(built.files[s.name + '-extended.bin']);
    const d = a[15], c = a[0] === 4 ? a[d + 37] : null;
    assert.equal(a[9], 144); assert.equal(a[10], 602); assert.equal(d, 144 + 602 ** 2);
    assert.equal(a[d], 1); assert.equal(a[d + 1], 0);
    assert.equal(b.length, a.length + 16); assert.equal(b[15], d + 16);
    assertFineParentTraceTrailer(b, { offset: d, limit: b[15], parentBound: a[d + 3] });
    assert.equal(b[d + 2], s.parentBound);
    const oldBits = new Uint32Array(a.buffer), newBits = new Uint32Array(b.buffer);
    const changed = new Set([15, d + 1, d + 2, ...(c === null ? [] : [d + 37, c + 1, c + 2])]);
    for (let i = 0; i < a.length; i++) if (!changed.has(i)) assert.equal(newBits[i < d ? i : i + 16], oldBits[i], `${s.name}:${i}`);
    assert.equal(b[d + 17], d); assert.equal(b[d + 18], a[d + 2] + 16);
    if (c !== null) { assert.equal(b[d + 53], c + 16); assert.equal(b[c + 17], d); assert.equal(b[c + 18], a[c + 2] + 16); }
    assert.ok(a.slice(144, d).every(v => v === 300));
    assert.ok(a.slice(16, 144).every(v => v === 100));
    assert.ok(s.rows.some(r => r.expected.active)); assert.ok(s.rows.some(r => r.cap === 'fine'));
    if (s.name !== 'v3-inside') {
      assert.ok(s.rows.some(r => r.expected.active && r.expected.outsideFine));
      assert.ok(s.rows.some(r => r.cap === 'point'));
    }
    for (const row of s.rows) assert.deepEqual(row.expected, nestedExpectation(row.lat, row.lon, s.centers));
  }
});

test('independent rectangular oracle has known core/blend/moat and transition values', () => {
  assert.equal(nestedExpectation(45, 16, [16]).field, 300);
  assert.ok(Math.abs(nestedExpectation(45, 16.03, [16]).field - 500) < 1e-8);
  assert.equal(nestedExpectation(45, 16.0402, [16]).field, 700);
  assert.equal(nestedExpectation(45, 10, [16]).field, 500);
  assert.equal(nestedExpectation(45, 14.75, [16]).field, 600);
  assert.equal(nestedExpectation(45, 17, [16, 17]).field, 100);
  const overlap = nestedExpectation(45, 16.03, [16, 16.03]);
  assert.ok(overlap.active && overlap.mask === 0);
});

test('sources keep actual sample helper and extend only after pinned transforms', () => {
  for (const variant of ['full', 'single', 'fused', 'pair']) {
    const a = built.files[variant + '-canonical.wgsl'], b = built.files[variant + '-extended.wgsl'];
    assert.match(a, /fn globalReliefTraceSample\(/); assert.doesNotMatch(a, /fn fineParentDomainTraceSample\(/);
    assert.match(b, /fn fineParentDomainTraceSample\(/); assert.match(b, /min\(parentDomain.z, distance\)/);
    assert.match(b, /fn nestedPointMain\(/); assert.match(b, /837421.0/);
    if (variant === 'fused') assert.match(b, /fn pointFusionField\(/);
    assert.notEqual(sha(a), sha(b));
  }
});

// Synthetic readbacks exercise the acceptance checker, not a claim of GPU work.
function readbacks(s) {
  const a = new Float32Array(s.count * 16), b = a.slice();
  for (let i = 0; i < s.count; i++) {
    const r = s.rows[i], e = r.expected, pointDistance = Math.max(2, e.pointEntry * .8);
    const v = [e.field, 1.2, 1e30, 0, e.field, e.weights[0], e.weights[1] || 0, e.mask,
      pointDistance, 1e30, 1.2, 1.5, 1, i, built.fixture.completion, 1];
    a.set(v, i * 16); b.set(v, i * 16);
    if (r.parentPath) {
      b[i * 16 + 1] = s.parentBound;
      b[i * 16 + 2] = r.cap === 'point' ? pointDistance : Math.min(pointDistance, e.fineEntry - 430);
    }
  }
  return [a, b];
}

test('acceptance rejects poisoned, incomplete, wrong-owner, self-consistent wrong-field and uncapped rows', () => {
  const s = built.fixture.scenarios[1];
  assert.ok(checkNestedResults(built.fixture, s, ...readbacks(s)).pointCaps > 0);
  const active = s.rows.findIndex(r => r.expected.active), parent = s.rows.findIndex(r => r.parentPath);
  const mutations = [
    (a, b) => { b[0] = NaN; }, (a, b) => { b[15] = 0; },
    (a, b) => { a[active * 16 + 5] = b[active * 16 + 5] = 0; },
    (a, b) => { a[0] = b[0] = a[4] = b[4] = -123; },
    (a, b) => { b[parent * 16 + 2] = 1e30; },
    (a, b) => { b[active * 16 + 1] = s.parentBound; },
  ];
  for (const mutate of mutations) { const [a, b] = readbacks(s); mutate(a, b); assert.throws(() => checkNestedResults(built.fixture, s, a, b)); }
});

test('staging writes only a NEW absolute private host tests directory with hashed inputs and manual UI', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'air-nested-fixture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const tests = path.join(root, 'tests'); await mkdir(tests);
  const destination = path.join(tests, 'fine-parent-nested-qa-test');
  const result = await stageFineParentNestedQA(destination);
  assert.equal(result.shaders, 8); assert.equal(result.scenarios, 4);
  await assert.rejects(stageFineParentNestedQA(destination), /EEXIST/);
  for (const invalid of ['relative', path.join(root, 'assets', 'fine-parent-nested-qa-test'), path.resolve('tests/fine-parent-nested-qa-test')]) {
    await assert.rejects(stageFineParentNestedQA(invalid), /absolute|private/);
  }
  const fixture = JSON.parse(await readFile(path.join(destination, 'fixture.json'), 'utf8'));
  for (const [name, hash] of Object.entries(fixture.hashes)) assert.equal(sha(await readFile(path.join(destination, name))), hash, name);
  assert.deepEqual((await readdir(root)), ['tests']);
  const html = await readFile(path.join(destination, 'index.html'), 'utf8');
  assert.match(html, /button.addEventListener\('click'/); assert.match(html, /fill\(NaN\)/);
  assert.match(html, /pendingMaps/); assert.match(html, /Promise.allSettled/);
  assert.match(html, /b.mapState==='mapped'\)b.unmap/); assert.match(html, /device\?\.destroy/);
  assert.match(html, /uncapturedErrors/); assert.match(html, /validationErrors/);
  // Parse the inline module without evaluating it or requesting a GPU.
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const parsed = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: script, encoding: 'utf8', windowsHide: true });
  assert.equal(parsed.status, 0, parsed.stderr);
});

test('all eight selected WGSL modules pass Naga when an explicit host is configured', t => {
  const exe = process.env.AIR_WGSL_VALIDATE || process.env.AIR_WGSL_VALIDATOR;
  if (!exe) return t.skip('Naga host not configured; source checks are not shader compilation or GPU evidence');
  for (const [name, code] of Object.entries(built.files).filter(([name]) => name.endsWith('.wgsl'))) {
    const result = spawnSync(exe, [], { input: code, encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.equal(result.status, 0, `${name}: ${result.error || ''}${result.stdout}${result.stderr}`);
  }
});
