import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { summarizeReports, run } from '../tools/summarize-optical-scheduling.mjs';

function report(gpu = 20, cpu = 10, capacity = 64, policy = 'always') {
  return { executionPassed: true, scenario: 'lab-profile', frames: 64, profiledFrame: 32, width: 512, height: 320,
    ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false, errors: [],
    adapterInfo: { vendor: 'nvidia', architecture: 'test', device: 'owned', description: 'fixture', isFallbackAdapter: false },
    timingScope: 'encoder work excludes queue.writeBuffer', directSolarPolicy: policy,
    beforeDispose: { graph: { transport: { capacity: [capacity, capacity] } } },
    gpuTimesNs: Array.from({ length: 64 }, (_, i) => i < 8 || i === 31 ? 110e9 : gpu * 1e6),
    records: Array.from({ length: 64 }, (_, i) => ({ frame: i + 1, phase: Math.floor(i / 16), poseId: i >= 32 && i < 48 ? 1 : 0,
      rootShift: Math.max(0, Math.min(i + 1 - 16, 16)) * .02, model: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, Math.fround(i / 100), 0, 0, 1],
      cameraPosition: [Math.max(0, Math.min(i + 1 - 40, 8)) * .005, 1, -23], sequence: { sampleIndex: i, count: 64, seed: 0 },
      cpuEncodeMs: i < 8 || i === 31 ? 110000 : cpu })) };
}
const triple = () => [report(), report(17, 7, 128), report()];

test('fixed warm/profile exclusions and actual capacities give component-only gates without mutating inputs', () => {
  const reports = triple(), before = structuredClone(reports), result = summarizeReports(reports);
  assert.equal(result.sampleFrames.length, 55); assert.equal(result.sampleFrames[0], 9); assert.equal(result.sampleFrames.at(-1), 64);
  assert.ok(!result.sampleFrames.includes(32));
  assert.deepEqual(result.runs.map(r => r.capacity), [[64, 64], [128, 128], [64, 64]]);
  assert.deepEqual(result.runs.map(r => [r.gpuMedianMs, r.cpuMedianMs]), [[20, 10], [17, 7], [20, 10]]);
  assert.equal(result.CPURecordingAccepted, true); assert.equal(result.gpuSpeedupAccepted, true);
  for (const key of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(result[key], false);
  assert.deepEqual(reports, before);
});

test('GPU and CPU drift/gain gates are independent and strict at five percent gain', () => {
  let a = [report(20, 10), report(18, 7, 128), report(24, 10)];
  let result = summarizeReports(a); assert.equal(result.gpuSpeedupAccepted, false); assert.equal(result.CPURecordingAccepted, true);
  a = [report(20, 10), report(17, 7, 128), report(20, 14)];
  result = summarizeReports(a); assert.equal(result.gpuSpeedupAccepted, true); assert.equal(result.CPURecordingAccepted, false);
  a = [report(20, 20), report(20, 20, 128), report(20, 20)];
  result = summarizeReports(a); assert.equal(result.gpuSpeedupAccepted, false); assert.equal(result.CPURecordingAccepted, false);
  a = [report(20, 20), report(19, 19, 128), report(20, 20)];
  result = summarizeReports(a); assert.equal(result.gpu.gain, .05); assert.equal(result.cpu.gain, .05);
  assert.equal(result.gpuSpeedupAccepted, false); assert.equal(result.CPURecordingAccepted, false);
});

test('Sun-elision rejection A/B/A retains its policy labels and unchanged capacity', () => {
  const result = summarizeReports([report(), report(24, 12, 64, 'sun-off'), report()]);
  assert.equal(result.experiment, 'direct-solar-elision');
  assert.deepEqual(result.runs.map(r => r.directSolarPolicy), ['always', 'sun-off', 'always']);
  assert.equal(result.gpuSpeedupAccepted, false); assert.equal(result.CPURecordingAccepted, false);
});

test('workload, adapter, root/pose/camera/sequence/flags/capacity and malformed timing drift reject', () => {
  const mutations = [r => { r.adapterInfo.device = 'other'; }, r => { r.width++; }, r => { r.qualityAccepted = true; },
    r => { r.errors.push('validation'); }, r => { r.records[20].phase++; }, r => { r.records[20].rootShift++; },
    r => { r.records[20].poseId = 1; }, r => { r.records[20].model[12]++; }, r => { r.records[20].cameraPosition[0]++; },
    r => { r.records[20].sequence.seed++; }, r => { delete r.records[20]; }, r => { r.gpuTimesNs[20] = 0; },
    r => { r.gpuTimesNs[20] = NaN; }, r => { r.records[20].cpuEncodeMs = -1; }, r => { r.beforeDispose.graph.transport.capacity = [128, ,]; }];
  for (const mutate of mutations) { const reports = triple(); mutate(reports[1]); assert.throws(() => summarizeReports(reports)); }
  let reports = triple(); reports[2].beforeDispose.graph.transport.capacity = [32, 32]; assert.throws(() => summarizeReports(reports));
  reports = triple(); reports[1].directSolarPolicy = 'sun-off'; assert.throws(() => summarizeReports(reports));
  assert.throws(() => summarizeReports([report(), report(), report()]));
});

async function files() {
  const root = await mkdtemp(join(tmpdir(), 'optical-scheduling-')), directories = ['a', 'b', 'a2'].map(n => join(root, n));
  const reports = triple(); const sha = b => createHash('sha256').update(b).digest('hex');
  for (const [i, directory] of directories.entries()) {
    await mkdir(directory); reports[i].pins = {};
    for (const frame of [1, 16, 32, 48, 64]) for (const suffix of ['scene.bin', 'focus.bin', 'resolved.bin', 'bvh.bin', 'uniform.bin', 'png']) {
      const name = suffix === 'png' ? `frame${frame}.png` : `frame${frame}-${suffix}`, bytes = Buffer.from('raw-' + name);
      await writeFile(join(directory, name), bytes); reports[i].pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
    }
    const source = Buffer.from('executed shader'); await writeFile(join(directory, 'shader.wgsl'), source);
    reports[i].pins['shader.wgsl'] = { bytes: source.length, sha256: sha(source) };
    const timestamps = Buffer.alloc(64 * 256);
    for (let frame = 0; frame < 64; frame++) {
      const begin = 2n ** 54n + BigInt(frame) * 121000000000n;
      timestamps.writeBigUInt64LE(begin, frame * 256); timestamps.writeBigUInt64LE(begin + BigInt(reports[i].gpuTimesNs[frame]), frame * 256 + 8);
    }
    await writeFile(join(directory, 'gpu-timestamps.bin'), timestamps);
    reports[i].pins['gpu-timestamps.bin'] = { bytes: timestamps.length, sha256: sha(timestamps) };
    await writeFile(join(directory, 'report.json'), JSON.stringify(reports[i]));
  }
  return { root, directories, reports, output: join(root, 'summary.json') };
}
test('receipt CLI authenticates every pinned file and performs exactly sixty raw comparisons', async () => {
  const f = await files();
  try {
    const result = await run([...f.directories, f.output]); assert.equal(result.byteExactComparisons, 60);
    assert.equal(result.capturedParityVerified, true); assert.equal(result.sourceReports.length, 3);
    assert.match(result.toolSourceSha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(JSON.parse(await readFile(f.output, 'utf8')), result);
    await assert.rejects(run([...f.directories, f.output]), /already exists/);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});
test('receipt CLI rejects corruption even in a pinned file outside the thirty image captures', async () => {
  const f = await files();
  try { await writeFile(join(f.directories[1], 'shader.wgsl'), 'corrupt'); await assert.rejects(run([...f.directories, f.output])); }
  finally { await rm(f.root, { recursive: true, force: true }); }
});
test('honestly repinned differing output is rejected by raw parity, not mistaken for a successful benchmark', async () => {
  const f = await files();
  try {
    const bytes = Buffer.from('different'); await writeFile(join(f.directories[1], 'frame32-scene.bin'), bytes);
    f.reports[1].pins['frame32-scene.bin'] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    await writeFile(join(f.directories[1], 'report.json'), JSON.stringify(f.reports[1]));
    await assert.rejects(run([...f.directories, f.output]), /mismatch/);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('report timing edits cannot bypass the authenticated BigInt timestamp packet', async () => {
  const f = await files();
  try {
    f.reports[1].gpuTimesNs[10]--;
    await writeFile(join(f.directories[1], 'report.json'), JSON.stringify(f.reports[1]));
    await assert.rejects(run([...f.directories, f.output]), /authenticated timestamps/);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});
