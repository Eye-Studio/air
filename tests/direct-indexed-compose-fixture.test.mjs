import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildDirectIndexedComposeFixture, composeCases, referenceCompose, validateComposeLayouts }
  from '../tools/direct-indexed-compose-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = fileURLToPath(new URL('../tools/direct-indexed-compose-fixture.mjs', import.meta.url));
const digest = text => createHash('sha256').update(text).digest('hex');
const positive = await buildDirectIndexedComposeFixture(root);
const actual = await loadRayTransport('direct');
const fn = (shader, name) => actual.builder.functionRange(shader, name).text;
const cases = composeCases({ diagnosticPort: positive.diagnosticPort });
const expectedCaseCount = positive.diagnosticPort ? 328 : 324;

test('bounded finite protocol inputs, alpha-one expectations and cross-workgroup indexing witnesses', () => {
  assert.equal(positive.format, 'direct-continuation-probe-v2');
  assert.equal(positive.input_stride, 352);
  assert.equal(positive.record_stride, 816);
  assert.equal(positive.expected.length, expectedCaseCount);
  assert.equal(cases.length, expectedCaseCount);
  assert.equal(positive.diagnosticPort, /\bdirectWaterDiagnostics\b/.test(actual.result.storedComposeWGSL));
  assert.ok(cases.slice(0, 324).every(c => c.slots[1][3] === 0));
  if (positive.diagnosticPort) {
    assert.equal(cases.filter(c => c.slots[1][3] > .5).length, 3);
    assert.match(positive.shader, /var<private> waterSurface: array<f32, 32>;/);
  } else {
    assert.doesNotMatch(positive.shader, /\bwaterSurface\b|\bdirectWaterDiagnostics\b/);
  }
  assert.equal(positive.names.length, expectedCaseCount);
  assert.equal(new Set(positive.names).size, expectedCaseCount);
  assert.equal(positive.inputs.length, expectedCaseCount * 88);
  assert.ok(positive.inputs.every(Number.isFinite));
  assert.ok(positive.expected.every(row => row.length === 4 && row.every(Number.isFinite) && row[3] === 1));
  assert.ok(Buffer.byteLength(JSON.stringify(positive)) < 4 * 1024 * 1024);
  assert.ok(Buffer.byteLength(positive.shader) < 1024 * 1024);
  assert.ok(positive.expected.length % 64 !== 0, 'padded final workgroup exercises entry bounds');
  for (const entry of ['seed', 'compose', 'reference']) {
    assert.match(fn(positive.shader, entry), /if \(gid.x >= arrayLength\(&fixtures\)\) \{ return; \}/);
  }
  assert.match(fn(positive.shader, 'compose'), /let recordIndex = gid.x;/);
  assert.match(fn(positive.shader, 'compose'), /directStageComposeStored\(recordIndex\)/);
  assert.match(fn(positive.shader, 'seed'), /directStageRecords\[gid.x\] = record;/);
  assert.doesNotMatch(fn(positive.shader, 'seed'), /\.slots\s*;/,
    'never snapshot the 352-byte slots aggregate in seed (selected Vulkan compiler crash regression)');
  assert.match(fn(positive.shader, 'seed'), /record\.base\.modeWater = fixtures\[gid.x\]\.slots\[0\]\.z;/);
  assert.equal(fn(positive.shader, 'expand'), 'fn expand() {}');
  assert.equal(fn(positive.shader, 'lighting'), 'fn lighting() {}');
  for (const index of [1, 63, 64, 65, 127, 128, 323]) {
    assert.notDeepEqual(positive.expected[index], positive.expected[0], `record ${index} detects index zero reads`);
  }
});
test('actual source declarations and helpers are byte-identical, independently laid out and identified', () => {
  assert.equal(positive.sourceSha256, digest(actual.source));
  assert.equal(positive.helperSha256, digest(readFileSync(positive.helperPath)));
  const structs = {};
  for (const name of Object.keys(actual.result.manifest.layouts)) {
    const source = name === 'Hit' ? actual.source : actual.result.files['direct-prepare.wgsl'];
    const text = source.match(new RegExp(`struct ${name}\\s*\\{[\\s\\S]*?\\}`))[0];
    structs[name] = text;
    assert.ok(positive.shader.includes(text), name);
    assert.equal(positive.structSha256[name], digest(text));
  }
  validateComposeLayouts(structs, actual.result.manifest);
  const wrong = structuredClone(actual.result.manifest);
  wrong.layouts.DirectContinuationPixel.stride += 16;
  assert.throws(() => validateComposeLayouts(structs, wrong), /layout differs/);
  const changed = { ...structs, Hit: structs.Hit.replace('t: f32', 't: vec4f') };
  assert.throws(() => validateComposeLayouts(changed, actual.result.manifest), /layout differs/);
  assert.equal(fn(positive.shader, 'directStageCompose'), fn(actual.result.helpersWGSL, 'directStageCompose'));
  assert.equal(fn(positive.shader, 'directStageComposeStored'), actual.result.storedComposeWGSL);
  assert.equal(positive.valueComposeSha256, digest(fn(actual.result.helpersWGSL, 'directStageCompose')));
  assert.equal(positive.storedComposeSha256, digest(actual.result.storedComposeWGSL));
  assert.doesNotMatch(positive.shader, /traceOpaque|traceWater|WaterSecondaryLeaf|directStagePrepare|directStageLight|\.surfaceId\s*=/);
  assert.doesNotMatch(readFileSync(cli, 'utf8'), /from ['"][^'"]*native\/tools/);
});

test('coverage includes strict thresholds, precedence, ray counts and nonuniform terminal weights/colors', () => {
  for (const slot of [[0, 2], [0, 3], [1, 0]]) {
    assert.deepEqual([...new Set(cases.map(c => c.slots[slot[0]][slot[1]]))].sort(), [0, .5, 1]);
  }
  assert.deepEqual([...new Set(cases.map(c => c.slots[1][2]))].sort(), [1, 2]);
  assert.deepEqual([...new Set(cases.map(c => c.slots[1][1]))].sort(), [0, Math.fround(.31), 1]);
  assert.ok(cases.some(c => c.slots[0][2] === 1 && c.slots[0][3] === 1), 'water precedes ordinary');
  for (const c of cases) {
    assert.equal(new Set([6, 8, 10, 12].map(i => c.slots[i][3])).size, 4);
    assert.equal(new Set([6, 8, 10, 12].map(i => JSON.stringify(c.slots[i].slice(0, 3)))).size, 4);
    assert.deepEqual(referenceCompose(c.slots, { diagnosticPort: positive.diagnosticPort }), positive.expected[cases.indexOf(c)]);
  }
  const prepared = cases.find(c => c.slots[0][2] === .5 && c.slots[0][3] === .5 && c.slots[2][0] === 0);
  assert.deepEqual(referenceCompose(prepared.slots), [...prepared.slots[4].slice(0, 3), 1]);
  const ordinary = cases.find(c => c.slots[0][2] === .5 && c.slots[0][3] === 1 && c.slots[2][0] === 0);
  assert.deepEqual(referenceCompose(ordinary.slots), [...ordinary.slots[6].slice(0, 3), 1]);
});

test('independent exactly representable attenuation/ordering witness and numeric exit omission rejection', async () => {
  const slots = Array.from({ length: 22 }, () => [0, 0, 0, 0]);
  slots[0][2] = 1;
  slots[1] = [1, .25, 2, 0];
  slots[2] = [1, 1, 0, 0];
  slots[3] = [1, 0, 0, 0];
  slots[5] = [1, 1, 1, 0];
  slots[6] = [2, 4, 8, .5];
  slots[8] = [4, 8, 16, .25];
  slots[10] = [8, 16, 32, .5];
  slots[12] = [16, 32, 64, .25];
  // Reflected .5 + transmitted 6 = 6.5; exit /2, then primary /3.
  const expected = [6.5, 13, 26].map(x => Math.fround(x / 2 * Math.fround(1 / 3)));
  assert.deepEqual(referenceCompose(slots), [...expected, 1]);
  assert.notDeepEqual(referenceCompose(slots, { omitExitAttenuation: true }), [...expected, 1]);
  const negative = await buildDirectIndexedComposeFixture(root, { omitExitAttenuation: true });
  const exit = 'color *= waterAttenuation(directStageRecords[recordIndex].base.primaryHit.t);';
  assert.equal(negative.shader, positive.shader.replace(exit, '/* Negative control: omit exit attenuation. */'));
  assert.deepEqual(negative.expected, positive.expected);
  assert.deepEqual(negative.inputs, positive.inputs);
  assert.deepEqual(negative.names, positive.names);
  assert.equal(fn(negative.shader, 'directStageCompose'), fn(positive.shader, 'directStageCompose'));
  assert.equal(fn(negative.shader, 'reference'), fn(positive.shader, 'reference'));
  let witnesses = 0;
  for (const c of cases) {
    const original = referenceCompose(c.slots, { diagnosticPort: positive.diagnosticPort });
    const omitted = referenceCompose(c.slots, { omitExitAttenuation: true, diagnosticPort: positive.diagnosticPort });
    if (original.some((v, k) => Math.abs(v - omitted[k]) > 3e-6 + 3e-6 * Math.abs(v))) witnesses++;
  }
  assert.equal(witnesses, 15, 'zero-Fresnel single-ray cases have no exit contribution; all 15 nonzero witnesses exceed unchanged tolerance');
});

test('source-root dynamically selects its own loader and actual Hit ABI without synthesizing surfaceId', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'air-compose-root-'));
  try {
    const helper = join(directory, 'tests/helpers/ray-transport.mjs');
    mkdirSync(join(directory, 'tests/helpers'), { recursive: true });
    writeFileSync(helper, `import { loadRayTransport as load } from ${JSON.stringify(pathToFileURL(join(root, 'tests/helpers/ray-transport.mjs')).href)};
export async function loadRayTransport(kind) {
  if (kind !== 'direct') throw new Error('Wrong transport');
  const actual = await load(kind);
  const source = actual.source.replace('uv: vec2f', 'fixtureCoordinates: vec2f');
  return { source, builder: actual.builder, result: actual.builder.generateDirectContinuations(source) };
}`);
    const selected = await buildDirectIndexedComposeFixture(directory);
    assert.equal(selected.helperPath, helper);
    assert.equal(selected.helperSha256, digest(readFileSync(helper)));
    assert.notEqual(selected.sourceSha256, positive.sourceSha256);
    assert.match(selected.shader, /fixtureCoordinates: vec2f/);
    assert.doesNotMatch(selected.shader, /\buv:\s*vec2f/);
    assert.doesNotMatch(selected.shader, /\.surfaceId\s*=/);
    assert.deepEqual(selected.inputs, positive.inputs);
    assert.deepEqual(selected.expected, positive.expected);
    assert.equal(selected.record_stride, 816);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('optional diagnostic root retains actual helper bytes and adds controlled record-dependent witnesses only', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'air-compose-diagnostic-'));
  const loaderURL = pathToFileURL(join(root, 'tests/helpers/ray-transport.mjs')).href;
  const makeRoot = (name, argument) => {
    const selectedRoot = join(directory, name);
    const helper = join(selectedRoot, 'tests/helpers/ray-transport.mjs');
    mkdirSync(join(selectedRoot, 'tests/helpers'), { recursive: true });
    writeFileSync(helper, `import { loadRayTransport as load } from ${JSON.stringify(loaderURL)};
export async function loadRayTransport(kind) {
  const actual = await load(kind);
  const result = actual.result;
  const original = actual.builder.functionRange(result.helpersWGSL, 'directStageCompose').text;
  const value = original.includes('directWaterDiagnostics(') ? original : original.replace('if (pixel.base.modeWater > 0.5) {',
    'if (pixel.base.modeWater > 0.5) {\\n    if (waterSurface[2] > 0.5) { return directWaterDiagnostics(pixel); }');
  result.helpersWGSL = result.helpersWGSL.replace(original, value);
  result.storedComposeWGSL = result.storedComposeWGSL.includes('directWaterDiagnostics(')
    ? result.storedComposeWGSL.replace('directWaterDiagnostics(directStageRecords[recordIndex])', 'directWaterDiagnostics(${argument})')
    : result.storedComposeWGSL.replace('if (directStageRecords[recordIndex].base.modeWater > 0.5) {',
      'if (directStageRecords[recordIndex].base.modeWater > 0.5) {\\n    if (waterSurface[2] > 0.5) { return directWaterDiagnostics(${argument}); }');
  return actual;
}`);
    return { selectedRoot, helper };
  };
  try {
    const { selectedRoot, helper } = makeRoot('valid', 'directStageRecords[recordIndex]');
    const selected = await buildDirectIndexedComposeFixture(selectedRoot);
    const loaded = await (await import(pathToFileURL(helper).href)).loadRayTransport('direct');
    const diagnosticCases = composeCases({ diagnosticPort: true });
    assert.equal(selected.diagnosticPort, true);
    assert.equal(selected.expected.length, 328);
    assert.equal(selected.inputs.length, 328 * 88);
    assert.ok(selected.inputs.every(Number.isFinite));
    assert.ok(selected.expected.every(row => row.every(Number.isFinite) && row[3] === 1));
    assert.equal(selected.record_stride, 816);
    assert.equal(selected.input_stride, 352);
    assert.ok(Buffer.byteLength(JSON.stringify(selected)) < 4 * 1024 * 1024);
    assert.deepEqual(selected.expected.slice(0, 324), positive.expected.slice(0, 324));
    assert.deepEqual(selected.inputs.slice(0, 324 * 88), positive.inputs.slice(0, 324 * 88));
    assert.equal((fn(selected.shader, 'directStageCompose').match(/return directWaterDiagnostics\(/g) ?? []).length, 1);
    assert.equal((fn(selected.shader, 'directStageComposeStored').match(/return directWaterDiagnostics\(/g) ?? []).length, 1);
    assert.equal(fn(selected.shader, 'directStageCompose'), fn(loaded.result.helpersWGSL, 'directStageCompose'));
    assert.equal(fn(selected.shader, 'directStageComposeStored'), loaded.result.storedComposeWGSL);
    assert.match(fn(selected.shader, 'directStageCompose'),
      /if \(pixel\.base\.modeWater > 0\.5\) \{\s*if \(waterSurface\[2\] > 0\.5\)/);
    assert.match(fn(selected.shader, 'directStageComposeStored'),
      /if \(directStageRecords\[recordIndex\]\.base\.modeWater > 0\.5\) \{\s*if \(waterSurface\[2\] > 0\.5\)/);
    assert.doesNotMatch(fn(selected.shader, 'seed'), /\.slots\s*;/, 'diagnostic root also retains scalar/vector storage reads');
    assert.equal(selected.valueComposeSha256, digest(fn(loaded.result.helpersWGSL, 'directStageCompose')));
    assert.equal(selected.storedComposeSha256, digest(loaded.result.storedComposeWGSL));
    assert.match(selected.shader, /var<private> waterSurface: array<f32, 32>;/);
    assert.match(fn(selected.shader, 'setup'), /waterSurface\[2\] = fixtures\[index\].slots\[1\].w;/);
    assert.match(fn(selected.shader, 'directWaterDiagnostics'), /^fn directWaterDiagnostics\(record: DirectContinuationPixel\) -> vec3f/);
    assert.doesNotMatch(fn(selected.shader, 'directWaterDiagnostics'), /fixtures\[|directStageRecords\[|surfaceId/);
    assert.match(selected.scope, /controlled record-dependent diagnostic port \(not actual geometry diagnostics\)/);
    assert.doesNotMatch(fn(selected.shader, 'directStageComposeStored'), /\bpixel\b/);
    const portExpected = index => {
      const at = index * 88;
      const input = selected.inputs;
      const f = Math.fround;
      return [f(input[at + 16] + f(input[at + 12] / 8)),
        f(input[at + 41] + f(input[at + 5] / 4)),
        f(input[at + 50] + f(input[at + 9] / 2)), 1];
    };
    for (let index = 324; index < 328; index++) {
      const slots = diagnosticCases[index].slots;
      assert.equal(slots[0][2], 1, 'all appended diagnostic witnesses are water-mode records');
      assert.deepEqual(selected.expected[index], referenceCompose(slots, { diagnosticPort: true }));
      if (index === 324) {
        assert.equal(slots[1][3], .5);
        assert.deepEqual(selected.expected[index], referenceCompose(slots), 'strict diagnostic threshold');
      } else {
        // Independent arithmetic from packed inputs; no WGSL or exported port-oracle invocation.
        const expected = portExpected(index);
        assert.deepEqual(selected.expected[index], expected);
        assert.ok(expected.slice(0, 3).every(v => v > 0));
        assert.notDeepEqual(expected, referenceCompose(slots), 'diagnostic branch must be observable');
        assert.notDeepEqual(expected, portExpected(0), 'port receiving wrong record zero is rejected regardless of that record mode');
      }
    }
    assert.equal(new Set(selected.expected.slice(325).map(row => JSON.stringify(row))).size, 3);
    const negative = await buildDirectIndexedComposeFixture(selectedRoot, { omitExitAttenuation: true });
    assert.deepEqual(negative.expected, selected.expected);
    assert.deepEqual(negative.inputs, selected.inputs);
    assert.equal(negative.shader, selected.shader.replace(
      'color *= waterAttenuation(directStageRecords[recordIndex].base.primaryHit.t);',
      '/* Negative control: omit exit attenuation. */'));
    assert.equal(fn(negative.shader, 'directStageCompose'), fn(selected.shader, 'directStageCompose'));
    assert.equal(fn(negative.shader, 'directWaterDiagnostics'), fn(selected.shader, 'directWaterDiagnostics'));
    const bad = makeRoot('bare-pixel', 'pixel');
    await assert.rejects(buildDirectIndexedComposeFixture(bad.selectedRoot), /expected indexed record argument, no bare pixel/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('diagnostic flag alone cannot override nonwater prepared or ordinary composition', () => {
  for (const water of [0, .5]) for (const ordinary of [0, .5, 1]) {
    const slots = cases[0].slots.map(row => [...row]);
    slots[0][2] = water;
    slots[0][3] = ordinary;
    slots[1][3] = 1;
    slots[2][0] = 0; // Disable primary attenuation so the expected color is independently explicit.
    const expected = [...slots[ordinary > .5 ? 6 : 4].slice(0, 3), 1];
    assert.deepEqual(referenceCompose(slots, { diagnosticPort: true }), expected,
      `water=${water}, ordinary=${ordinary}: diagnostic guard is nested inside strict water mode`);
    assert.deepEqual(referenceCompose(slots, { diagnosticPort: true, omitExitAttenuation: true }), expected);
    const diagnostic = [Math.fround(slots[4][0] + Math.fround(slots[3][0] / 8)),
      Math.fround(slots[10][1] + Math.fround(slots[1][1] / 4)),
      Math.fround(slots[12][2] + Math.fround(slots[2][1] / 2)), 1];
    assert.notDeepEqual(expected, diagnostic, 'a misplaced top-level diagnostic guard must be observable');
  }
});

test('CLI accepts only the bounded contract and never overwrites an existing output', () => {
  const directory = mkdtempSync(join(tmpdir(), 'air-compose-cli-'));
  const output = join(directory, 'fresh.json');
  const run = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 30000 });
  try {
    const first = run([root, output]);
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), positive);
    const snapshot = readFileSync(output, 'utf8');
    assert.notEqual(run([root, output]).status, 0);
    assert.equal(readFileSync(output, 'utf8'), snapshot);
    for (const args of [[], [root], [root, output, '--unknown'], [root, output, '--omit-exit-attenuation', '--omit-exit-attenuation']]) {
      const result = run(args);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Usage:/);
    }
    const negativeOutput = join(directory, 'negative.json');
    const negative = run([root, negativeOutput, '--omit-exit-attenuation']);
    assert.equal(negative.status, 0, negative.stderr);
    const parsed = JSON.parse(readFileSync(negativeOutput, 'utf8'));
    assert.equal(parsed.omitExitAttenuation, true);
    assert.deepEqual(parsed.expected, positive.expected);
    assert.deepEqual(parsed.inputs, positive.inputs);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
