import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { analyzeRasterVertexPrecision as analyze, analyzeSharedRasterStreams } from '../tools/character-raster-vertex-analysis.mjs';

const input = 'a'.repeat(64);
function setup(edit = () => {}) {
  const positions = Float32Array.from([0, 1, -2, 3, 4, 5, 6, 7, 8]);
  const normals = Float32Array.from([0, 1, 0, 1, 0, 0, 0, 0, 1]);
  const bytes = new Uint8Array(72), view = new DataView(bytes.buffer);
  [...positions, ...normals].forEach((n, i) => view.setFloat32(i * 4, n, true));
  edit(view);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const fixture = { mesh: { vertexCount: 3 }, cases: [{ name: 'run-turn', positions, normals }] };
  const report = { inputSha256: input, vertices: 3,
    vertexBanks: { [sha256]: { sha256, vertices: 3, base64: Buffer.from(bytes).toString('base64') } },
    rows: ['mono', 'stereo'].map(layout => ({ layout, name: 'run-turn', vertexKey: sha256, status: 0, outputs: [{}, {}, {}] })) };
  return { fixture, report, key: sha256 };
}

test('compares LE positions then normals against ORIGINAL CPU arrays without granting acceptance', async () => {
  const { fixture, report } = setup(view => { view.setFloat32(0, .125, true); view.setFloat32(36 + 4, .5, true); });
  // No skin source or matrices: the original CPU arrays are the sole numerical reference.
  const result = await analyze(report, fixture, input), facts = result.cases[0];
  assert.deepEqual(facts.positions, { maxL2: .125, wordMismatches: 1, vertexMismatches: 1 });
  assert.deepEqual(facts.normals, { maxL2: .5, wordMismatches: 1, vertexMismatches: 1 });
  assert.equal(result.rasterAcceptance, false);assert.equal(result.worldAcceptance, false);assert.equal(result.defaultAcceptance, false);
  fixture.cases[0].positions[0] = .125;
  fixture.cases[0].normals[1] = .5;
  const exact = await analyze(report, fixture, input);
  assert.equal(exact.cases[0].positions.wordMismatches, 0);assert.equal(exact.cases[0].normals.maxL2, 0);
});

test('word comparison preserves signed zero and reports vector L2, not component maximum', async () => {
  const { fixture, report } = setup(view => { view.setFloat32(0, -0, true);view.setFloat32(12, 6, true);view.setFloat32(16, 8, true); });
  const result = await analyze(report, fixture, input);
  assert.deepEqual(result.cases[0].positions, { maxL2: 5, wordMismatches: 3, vertexMismatches: 2 });
});

test('requires one status-zero mono/stereo row per case with a shared key', async () => {
  for (const edit of [r => { r.rows.pop(); }, r => { r.rows.push({ ...r.rows[0] }); },
    r => { r.rows[1].layout = 'mono'; }, r => { r.rows[1].vertexKey = 'b'.repeat(64); },
    r => { r.rows[1].status = 1; }, r => { r.rows[0].outputs = []; }]) {
    const { fixture, report } = setup();edit(report);
    await assert.rejects(analyze(report, fixture, input), /Invalid raster vertex diagnosis/);
  }
  const { fixture, report } = setup();
  report.rows.push({ ...report.rows[0], control: 'current', vertexKey: 'b'.repeat(64) });
  assert.equal((await analyze(report, fixture, input)).cases.length, 1);
});

test('rejects corrupt digest, length, base64, metadata and input binding', async () => {
  for (const edit of [(r,k) => { r.vertexBanks[k].sha256 = 'b'.repeat(64); },
    (r,k) => { r.vertexBanks[k].base64 = 'A'.repeat(96); },
    (r,k) => { r.vertexBanks[k].base64 = r.vertexBanks[k].base64.slice(4); },
    (r,k) => { r.vertexBanks[k].base64 = '!'.repeat(96); },
    (r,k) => { r.vertexBanks[k].vertices = 4; },
    (r,k) => { delete r.vertexBanks[k]; }, r => { r.inputSha256 = 'b'.repeat(64); }]) {
    const { fixture, report, key } = setup();edit(report,key);
    await assert.rejects(analyze(report, fixture, input), /Invalid raster vertex diagnosis/);
  }
  const { fixture, report } = setup();
  await assert.rejects(analyze(report, fixture, 'bad-input'), /input hash binding/);
});

test('rejects digest-valid nonfinite GPU positions/normals and malformed CPU references', async () => {
  for (const offset of [0,36]) for (const value of [NaN,Infinity,-Infinity]) {
    const { fixture, report } = setup(view => view.setFloat32(offset,value,true));
    await assert.rejects(analyze(report,fixture,input),/nonfinite GPU/);
  }
  for (const edit of [f => { f.cases[0].positions = [0]; }, f => { f.cases[0].normals[0] = NaN; },
    f => { f.mesh.vertexCount = 2 ** 32; }]) {
    const { fixture, report } = setup();edit(fixture);
    await assert.rejects(analyze(report,fixture,input),/Invalid raster vertex diagnosis/);
  }
});

function archiveMrt(bytes, format) {
  return { format, sha256: createHash('sha256').update(bytes).digest('hex'), base64: Buffer.from(bytes).toString('base64') };
}

function sharedReport() {
  const { report, key } = setup();
  const banks = ['rgba16float', 'rgba32float', 'rgba16float'].map((format, i) =>
    archiveMrt(new Uint8Array(128 * 128 * (i === 1 ? 16 : 8)), format));
  return { ...report, width: 128, height: 128,
    rows: ['mono', 'stereo'].flatMap(layout => ['idle', 'run', 'run-turn', 'jump'].map(name => ({ layout, name,
      status: 0, vertexKey: key, sharedStreamInputKey: key, outputs: [[], banks, []], sharedStreamCpuOutputs: banks }))) };
}

test('shared stream diagnosis checks the GPU arm exactly without canonical CPU/quality admission', async () => {
  const result = await analyzeSharedRasterStreams(sharedReport(), input);
  assert.equal(result.cases.length, 8);assert.equal(result.sharedStreamsExact, true);
  assert.ok(result.cases.every(row => row.exact && row.banks.length === 3 && row.banks.every(bank => bank.exact)));
  for (const key of ['canonicalCpuEquivalence', 'rasterAcceptance', 'defaultAccepted', 'worldAccepted', 'performanceAccepted']) assert.equal(result[key], false);
  const report = sharedReport(), bytes = new Uint8Array(128 * 128 * 8);
  bytes[0] = 1;
  report.rows[0].sharedStreamCpuOutputs = [archiveMrt(bytes, 'rgba16float'), ...report.rows[0].sharedStreamCpuOutputs.slice(1)];
  const changed = await analyzeSharedRasterStreams(report, input);
  assert.equal(changed.sharedStreamsExact, false);assert.equal(changed.cases[0].banks[0].exact, false);
  assert.equal(changed.cases[0].banks[1].exact, true);assert.equal(changed.cases[1].exact, true);
});

test('shared stream diagnosis rejects hash poison in either MRT arm or the actual vertex bank', async () => {
  for (const edit of [r => { r.rows[0].outputs[1][0] = { ...r.rows[0].outputs[1][0], sha256: '0'.repeat(64) }; },
    r => { r.rows[0].sharedStreamCpuOutputs = r.rows[0].sharedStreamCpuOutputs.map((b,i) => i === 1 ? { ...b, sha256: '0'.repeat(64) } : b); },
    r => { r.vertexBanks[r.rows[0].vertexKey].base64 = 'A'.repeat(96); },
    r => { r.vertexBanks[r.rows[0].vertexKey].base64 = 'AAAA'; },
    r => { r.rows[0].sharedStreamCpuOutputs = []; },
    r => { r.rows[0].outputs[1][1] = { ...r.rows[0].outputs[1][1], format: 'rgba16float' }; },
    r => { r.rows[0].sharedStreamCpuOutputs = r.rows[0].sharedStreamCpuOutputs.map((b,i) => i === 2 ? { ...b, base64: 'AAAA' } : b); }]) {
    const report = sharedReport();edit(report);
    await assert.rejects(analyzeSharedRasterStreams(report, input), /Invalid raster vertex diagnosis/);
  }
});

test('shared stream diagnosis binds input, dimensions, unique eight-case inventory and key identity', async () => {
  for (const edit of [r => { r.inputSha256 = 'b'.repeat(64); }, r => { r.width = 64; },
    r => { r.rows.pop(); }, r => { r.rows[1] = { ...r.rows[0] }; },
    r => { r.rows[0].status = 1; }, r => { r.rows[0].sharedStreamInputKey = 'b'.repeat(64); },
    r => { r.rows[4].vertexKey = r.rows[4].sharedStreamInputKey = 'b'.repeat(64); },
    r => { delete r.vertexBanks[r.rows[0].vertexKey]; }]) {
    const report = sharedReport();edit(report);
    await assert.rejects(analyzeSharedRasterStreams(report, input), /Invalid raster vertex diagnosis/);
  }
});
