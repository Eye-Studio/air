import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
const [fixtureDirectory, originalRanges, reviewedRanges, outputPath, ...extra] = process.argv.slice(2);
if (!fixtureDirectory || !originalRanges || !reviewedRanges || !outputPath || extra.length) throw Error('Expected fixture directory, original/reviewed ranges, new output');
const root = resolve(fixtureDirectory), sha = bytes => createHash('sha256').update(bytes).digest('hex');
const load = async path => { const bytes = await readFile(path); return { bytes, value: JSON.parse(bytes) }; };
const [{ value: receipt }, { bytes: fixtureBytes, value: fixture }, { bytes: gpuBytes, value: gpu }, before, after] = await Promise.all([
  load(join(root, 'receipt.json')), load(join(root, 'fixture.json')), load(join(root, 'report.json')),
  load(resolve(originalRanges)), load(resolve(reviewedRanges)),
]);
const legacyCodes = ['97ae78be787047431d2d7a6860a73fa2ae99e40722de785eaad6e15f53eccd21',
  '19b419a3fe191a11ff010bfda9b5b6eb586a154d6d648d8020f5870cc380a5b5'];
const mode = receipt.mode ?? (receipt.codeSHA256 === legacyCodes[0] ? 'field' : undefined);
if (!['field', 'point-domain'].includes(mode)) throw Error('Explicit verified fixture mode required');
const pointMode = mode === 'point-domain', stride = pointMode ? 8 : 4;
if (receipt.fixtureSHA256 ? sha(fixtureBytes) !== receipt.fixtureSHA256
  : !legacyCodes.includes(receipt.codeSHA256)) throw Error('Complete fixture hash required');
const expected = { schema: 1, entryPoint: 'mixedEnclosureMain', code: fixture.code,
  buffers: [{ id: 'uniforms', path: 'uniforms.bin', kind: 'uniform' },
    { id: 'relief', path: 'relief.bin', kind: 'storage' }, { id: 'cases', path: 'cases.bin', kind: 'storage' },
    { id: 'output', size: 6936 * stride * 4, kind: 'storage' }],
  groups: [[{ binding: 0, buffer: 'uniforms' }, { binding: 18, buffer: 'relief' }], [], [],
    [{ binding: 0, buffer: 'cases' }, { binding: 1, buffer: 'output' }]],
  dispatch: [217, 1, 1], output: 'output', outputBytes: 6936 * stride * 4,
  completion: { strideWords: stride, offsetWords: 3, value: 1150959616 } };
if (Object.keys(fixture).sort().join() !== Object.keys(expected).sort().join()
  || Object.keys(expected).some(key => JSON.stringify(fixture[key]) !== JSON.stringify(expected[key]))) {
  throw Error('Fixture descriptor contract drift');
}
if (sha(before.bytes) !== receipt.rangesSHA256 || sha(fixture.code) !== receipt.codeSHA256
  || before.value.workloadSHA256 !== receipt.workloadSHA256 || after.value.workloadSHA256 !== receipt.workloadSHA256
  || JSON.stringify(before.value.cases) !== JSON.stringify(after.value.cases)
  || JSON.stringify(before.value.summaries) !== JSON.stringify(after.value.summaries)) throw Error('Frozen measured/report coupling drift');
for (const [name, hash] of Object.entries(receipt.inputSHA256)) {
  if (!/^[a-z]+$/.test(name) || sha(await readFile(join(root, name + '.bin'))) !== hash) throw Error('GPU input identity drift');
}
if (gpu.status !== 'PASS' || !Array.isArray(gpu.errors) || gpu.errors.length
  || receipt.cases !== 408 || receipt.samplesPerCase !== 17 || receipt.outputs !== 6936
  || gpu.completionRecords !== receipt.outputs || gpu.words?.length !== receipt.outputs * stride
  || !gpu.words.every(v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff)) throw Error('GPU execution/completion scope');
const floats = new Float32Array(Uint32Array.from(gpu.words).buffer);
const models = [2, 0.05].map(error => ({ positionErrorMetres: error, witnesses: 0, violations: 0,
  controlViolations: 0, flagMismatches: 0,
  ...(pointMode ? { maximumCoordinateSpan: [0, 0] } : {}) }));
const controlCases = new Set();
for (let i = 0; i < receipt.outputs; i++) {
  const c = after.value.cases[Math.floor(i / 17)], model = models.find(m => m.positionErrorMetres === c.error);
  const base = i * stride, flag = floats[base + (pointMode ? 2 : 1)];
  if (!model || !Number.isFinite(floats[base]) || floats[base + 3] !== 1234 || ![0, 1].includes(flag)
    || !pointMode && ![0, 1].includes(floats[base + 2])) throw Error('Invalid GPU witness/canary');
  let contained, control;
  if (pointMode) {
    const [x, y] = floats.subarray(base, base + 2), bounds = Array.from(floats.subarray(base + 4, base + 8));
    if (!Number.isFinite(y) || !bounds.every(Number.isFinite) || bounds[0] > bounds[1] || bounds[2] > bounds[3]) throw Error('Invalid point-coordinate enclosure');
    contained = x >= bounds[0] && x <= bounds[1] && y >= bounds[2] && y <= bounds[3];
    control = x !== (bounds[0] + bounds[1]) / 2 || y !== (bounds[2] + bounds[3]) / 2;
    model.maximumCoordinateSpan[0] = Math.max(model.maximumCoordinateSpan[0], bounds[1] - bounds[0]);
    model.maximumCoordinateSpan[1] = Math.max(model.maximumCoordinateSpan[1], bounds[3] - bounds[2]);
  } else {
    contained = floats[base] >= Math.fround(c.field[0]) && floats[base] <= Math.fround(c.field[1]);
    control = floats[base + 2] === 1;
  }
  model.witnesses++;
  if (!contained) model.violations++;
  if (Number(contained) !== flag) model.flagMismatches++;
  if (control) { model.controlViolations++; controlCases.add(Math.floor(i / 17)); }
}
const status = models.every(m => m.witnesses === 3468 && m.violations === 0 && m.flagMismatches === 0
  && (pointMode ? m.controlViolations > 0 : m.controlViolations === m.witnesses))
  && controlCases.size === receipt.cases ? 'PASS' : 'FAIL';
const result = { schema: 1, status, scope: receipt.scope, adapter: gpu.adapter,
  compileMillis: gpu.compileMillis, compileScope: gpu.scope,
  gpuReportSHA256: sha(gpuBytes), fixtureSHA256AtVerification: sha(fixtureBytes),
  legacyReceiptWithoutFixtureHash: !receipt.fixtureSHA256,
  originalRangesSHA256: sha(before.bytes), reviewedRangesSHA256: sha(after.bytes),
  unchangedMeasuredCasesAndSummaries: true, codeSHA256: receipt.codeSHA256,
  completionRecords: gpu.completionRecords, errors: gpu.errors,
  negativeControl: pointMode ? 'Post-read collapse of each live GPU interval to its zero-width midpoint' : 'GPU radial-only field, omitting both height layers',
  controlDiscriminatingCases: controlCases.size, models };
await writeFile(resolve(outputPath), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(result));
if (status !== 'PASS') process.exitCode = 1;
