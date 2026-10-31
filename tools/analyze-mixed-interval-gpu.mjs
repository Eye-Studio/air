import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const [ancestorDir, intervalDir, rootDir, costDir, referencePath, domainsPath, outputPath, ...extra] = process.argv.slice(2);
if ([ancestorDir, intervalDir, rootDir, costDir, referencePath, domainsPath, outputPath].some(v => !v) || extra.length) {
  throw Error('Expected ancestor/interval/root/cost directories, current rows, CPU domains, new summary path');
}
const sha = b => createHash('sha256').update(b).digest('hex');
const uints = a => Array.isArray(a) && a.every(v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff);
const floats = a => new Float32Array(Uint32Array.from(a).buffer);
const demand = (condition, message) => { if (!condition) throw Error(message); };
async function gate(directory, count, stride) {
  const root = resolve(directory), fixtureBytes = await readFile(join(root, 'fixture.json'));
  const receipt = JSON.parse(await readFile(join(root, 'receipt.json'))), fixture = JSON.parse(fixtureBytes);
  const reportBytes = await readFile(join(root, 'report.json')), report = JSON.parse(reportBytes);
  demand(sha(fixtureBytes) === receipt.fixtureSHA256 && fixture.schema === 1, 'Fixture identity/schema');
  demand(sha(fixture.code) === (receipt.codeSHA256 ?? receipt.baselineCodeSHA256), 'Shader identity');
  if (fixture.comparisonCode) demand(sha(fixture.comparisonCode) === receipt.candidateCodeSHA256, 'Paired shader identity');
  const inputs = {};
  for (const [name, expected] of Object.entries(receipt.inputSHA256)) {
    demand(/^[a-z]+$/.test(name), 'Local buffer identifier');
    inputs[name] = await readFile(join(root, name + '.bin'));
    demand(sha(inputs[name]) === expected, 'Input identity: ' + name);
    demand(fixture.buffers.some(b => b.id === name && b.path === name + '.bin'), 'Input descriptor identity');
  }
  demand(report.status === 'PASS' && Array.isArray(report.errors) && report.errors.length === 0
    && report.completionRecords === count && uints(report.words) && report.words.length === count * stride,
  'Execution/readback completion');
  demand(fixture.output === 'output' && fixture.outputBytes === count * stride * 4
    && fixture.buffers.find(b => b.id === 'output')?.size === fixture.outputBytes
    && fixture.completion.strideWords === stride && fixture.completion.offsetWords === 3
    && fixture.completion.value === 1150959616, 'Output/completion descriptor');
  const values = floats(report.words);
  for (let i = 0; i < count; i++) for (let word = 3; word < stride; word += 4) {
    demand(values[i * stride + word] === 1234, 'Output canary');
  }
  return { receipt, fixture, report, inputs, values, reportSHA256: sha(reportBytes) };
}
const ancestor = await gate(ancestorDir, 604, 8), interval = await gate(intervalDir, 408, 16);
const root = await gate(rootDir, 5052, 12), cost = await gate(costDir, 5052, 4);
demand([ancestor, interval, root, cost].every(g => JSON.stringify(g.report.adapter) === JSON.stringify(root.report.adapter)), 'Adapter identity');
demand(cost.receipt.numericReportSHA256 === root.reportSHA256
  && cost.receipt.numericFixtureSHA256 === root.receipt.fixtureSHA256, 'Numeric/cost receipt chain');
for (const name of Object.keys(root.receipt.inputSHA256)) {
  demand(root.receipt.inputSHA256[name] === cost.receipt.inputSHA256[name], 'Numeric/cost input chain: ' + name);
}
for (const name of ['uniforms', 'relief', 'nodes', 'levels']) {
  demand(root.receipt.inputSHA256[name] === interval.receipt.inputSHA256[name], 'Interval/root input chain: ' + name);
}
demand(ancestor.receipt.workloadSHA256 === root.receipt.workloadSHA256
  && interval.receipt.workloadSHA256 === root.receipt.workloadSHA256
  && ancestor.inputs.ranges.subarray(0, root.inputs.nodes.length).equals(root.inputs.nodes)
  && root.inputs.levels.subarray(32).equals(ancestor.inputs.levels.subarray(0, root.inputs.levels.length - 32)),
'Ancestor/interval/root captured data chain');
const domainBytes = await readFile(resolve(domainsPath)), domains = JSON.parse(domainBytes);
const referenceBytes = await readFile(resolve(referencePath)), reference = JSON.parse(referenceBytes);
demand(sha(domainBytes) === interval.receipt.rangesSHA256 && domains.cases.length === 408
  && sha(referenceBytes) === root.receipt.referenceSHA256 && uints(reference.words) && reference.words.length === 5052 * 4,
'Captured generation/report identities');
const requests = new Uint32Array(ancestor.inputs.requests.buffer.slice(ancestor.inputs.requests.byteOffset,
  ancestor.inputs.requests.byteOffset + ancestor.inputs.requests.byteLength));
const ancestorGroups = {};
for (let i = 0; i < 604; i++) {
  const p = i * 8, q = i * 12, f = ancestor.values, expected = requests.subarray(q + 8, q + 12);
  const group = ancestorGroups[ancestor.receipt.labels[i].type] ??= { count: 0, controlsRejected: 0 };
  group.count++;
  demand(ancestor.report.words[p] === expected[0] && ancestor.report.words[p + 1] === expected[1]
    && f[p + 4] === expected[3] && f[p + 5] === expected[2] && f[p + 2] === 1, 'Ancestor result mismatch');
  const controlMatches = expected[3] === 0 || expected[0] === 0 && expected[1] === 0;
  demand(f[p + 6] === Number(controlMatches), 'Ancestor control mismatch');
  if (!controlMatches) group.controlsRejected++;
}
demand(ancestorGroups['actual-parent'].count === 408 && ancestorGroups['actual-point'].count === 180
  && ancestorGroups.invalid.count === 15 && ancestorGroups['signed-zero'].count === 1, 'Ancestor coverage');
const models = [2, 0.05].map(error => ({ error, cases: 0, witnesses: 0, positive: 0, usefulPositive: 0, controlViolations: 0 }));
for (let i = 0; i < 408; i++) {
  const c = domains.cases[i], p = i * 16, f = interval.values, model = models.find(m => m.error === c.error);
  demand(model && Array.from(f.subarray(p, p + 16)).every(Number.isFinite), 'Finite interval output');
  demand(f[p + 2] === 1 && f[p] <= f[p + 1] && f[p + 4] <= f[p + 5] && f[p + 6] === 0
    && f[p + 4] >= f[p] && f[p + 5] <= f[p + 1] && f[p + 13] === 17, 'Complete interval witness enclosure');
  demand(f[p + 8] >= 0 && f[p + 8] <= f[p + 9] && f[p + 9] <= 1
    && f[p + 14] >= 0.05 - 1e-7 && f[p + 10] === Number(f[p] > f[p + 14])
    && f[p + 12] === 17, 'Interval weights/classification/control');
  model.cases++; model.witnesses += 17; model.positive += f[p + 10];
  if (f[p + 10] === 1 && c.recordedProbesWithinSegment > 1) model.usefulPositive++;
  model.controlViolations += f[p + 12];
}
const original = floats(reference.words);
const rootSummary = { rays: 5052, pairedRootDifferences: 0, baselineQueries: 0, candidateQueries: 0,
  attempts: 0, skips: 0, repairs: 0, frozenRootDifferences: 0, frozenQueryDifferences: 0,
  frozenHitMissDifferences: 0, frozenMaximumRootDifference: 0 };
for (let i = 0; i < 5052; i++) {
  const p = i * 12, f = root.values, a = f[p], b = f[p + 4];
  demand(Number.isFinite(a) && Number.isFinite(b) && [1, 5, 6, 8, 9].every(k => Number.isInteger(f[p + k]) && f[p + k] >= 0), 'Finite root/counters');
  const same = root.report.words[p] === root.report.words[p + 4];
  demand(f[p + 10] === Number(same) && f[p + 9] === 0 && f[p + 6] <= f[p + 8], 'Root flags/repairs');
  rootSummary.pairedRootDifferences += Number(!same);
  rootSummary.baselineQueries += f[p + 1]; rootSummary.candidateQueries += f[p + 5];
  rootSummary.attempts += f[p + 8]; rootSummary.skips += f[p + 6]; rootSummary.repairs += f[p + 9];
  rootSummary.frozenRootDifferences += Number(root.report.words[p] !== reference.words[i * 4]);
  rootSummary.frozenQueryDifferences += Number(root.report.words[p + 1] !== reference.words[i * 4 + 1]);
  rootSummary.frozenHitMissDifferences += Number((a < 0) !== (original[i * 4] < 0));
  if (a >= 0 && original[i * 4] >= 0) rootSummary.frozenMaximumRootDifference = Math.max(rootSummary.frozenMaximumRootDifference, Math.abs(a - original[i * 4]));
}
demand(rootSummary.pairedRootDifferences === 0, 'Strict current paired root gate');
const timing = cost.report.timing;
demand(uints(cost.report.comparisonWords) && cost.report.comparisonWords.length === 5052 * 4
  && timing?.batch === 8 && timing.samples === 16 && timing.warmup === 4
  && timing.rawMs?.length === 2 && timing.rawMs.every(a => a.length === 16 && a.every(v => Number.isFinite(v) && v > 0))
  && timing.order.length === 16 && timing.order.every((a, i) => a[0] === i % 2 && a[1] === 1 - i % 2), 'Paired timing protocol');
const timedRootFidelity = { pairedDifferences: 0, baselineVsInstrumentedDifferences: 0,
  candidateVsInstrumentedDifferences: 0, instrumentedHitMissDifferences: 0, maximumInstrumentedDifference: 0 };
const comparison = floats(cost.report.comparisonWords);
for (let i = 0; i < 5052; i++) {
  demand(cost.report.words[i * 4] === cost.report.comparisonWords[i * 4]
    && Number.isFinite(cost.values[i * 4]) && cost.report.comparisonWords[i * 4 + 3] === 1150959616,
  'Separate-pipeline cost roots/canaries');
  timedRootFidelity.baselineVsInstrumentedDifferences += Number(cost.report.words[i * 4] !== root.report.words[i * 12]);
  timedRootFidelity.candidateVsInstrumentedDifferences += Number(cost.report.comparisonWords[i * 4] !== root.report.words[i * 12 + 4]);
  timedRootFidelity.instrumentedHitMissDifferences += Number((cost.values[i * 4] < 0) !== (root.values[i * 12] < 0));
  if (cost.values[i * 4] >= 0 && root.values[i * 12] >= 0) {
    timedRootFidelity.maximumInstrumentedDifference = Math.max(timedRootFidelity.maximumInstrumentedDifference,
      Math.abs(cost.values[i * 4] - root.values[i * 12]), Math.abs(comparison[i * 4] - root.values[i * 12 + 4]));
  }
}
const median = a => { const b = [...a].sort((x, y) => x - y); return (b[7] + b[8]) / 16; };
const times = timing.rawMs.map(median);
demand(times.every((v, i) => Math.abs(v - timing.medianPerDispatchMs[i]) < 1e-9), 'Timestamp median reduction');
const result = { schema: 1, numericStatus: 'PASS', scope: 'Isolated component acceptance/rejection only; not scene, native/browser parity, continuous certificate or FPS.',
  adapter: root.report.adapter, ancestorGroups, intervalModels: models, rootSummary, timedRootFidelity,
  numericSourceChainVerified: true,
  frozenOracleNote: 'Frozen earlier rows do not match this baseline bitwise; cause unassigned. Paired current roots match, but cross-run/source fidelity is not established.',
  cost: { baselineMilliseconds: times[0], candidateMilliseconds: times[1], slowdownPercent: (times[1] / times[0] - 1) * 100,
    baselineGuard: 'Both arms include the same extra resource-presence check',
    baselineCompileMillis: cost.report.compileMillis, candidateCompileMillis: cost.report.comparisonCompileMillis,
    compileScope: 'Pipeline creation observations, cache state unknown; not production startup',
    decision: times[1] >= times[0] ? 'CLOSED-no-integration-or-unchanged-retry' : 'Component-only-positive-no-promotion' },
  reportSHA256: Object.fromEntries(Object.entries({ ancestor, interval, root, cost }).map(([name, g]) => [name, g.reportSHA256])),
  productionPromoted: false };
await writeFile(resolve(outputPath), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(result));
