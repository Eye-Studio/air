import assert from 'node:assert/strict';
import { readFile, writeFile, lstat } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const sha = b => createHash('sha256').update(b).digest('hex');
const same = (a, b) => assert.deepEqual(a, b, 'Optical workload/control mismatch');
function dense(a, n) { assert.ok(Array.isArray(a) && a.length === n && Array.from({ length: n }, (_, i) => Object.hasOwn(a, i)).every(Boolean)); }
function finiteArray(a, n) { dense(a, n); assert.ok(a.every(Number.isFinite)); }
function configuration(r) {
  const capacity = r.beforeDispose?.graph?.transport?.capacity;
  finiteArray(capacity, 2); assert.ok(capacity.every(v => Number.isInteger(v) && v >= 1 && v <= 128));
  assert.ok(['always', 'sun-off'].includes(r.directSolarPolicy));
  return { capacity: capacity.slice(), directSolarPolicy: r.directSolarPolicy };
}
const median = a => a.toSorted((x, y) => x - y)[Math.floor(a.length / 2)];

/** Numeric component gates only. Raw parity/provenance is checked separately by
 * the CLI. No ordinary, quality, whole-game performance or FPS admission. */
export function summarizeReports(reports) {
  dense(reports, 3); const configurations = [], fingerprints = [];
  const runs = reports.map((r, run) => {
    assert.ok(r && r.executionPassed === true && r.scenario === 'lab-profile' && r.frames === 64 && r.profiledFrame === 32);
    for (const key of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(r[key], false);
    same(r.errors, []);
    assert.ok(Number.isInteger(r.width) && r.width > 0 && r.width <= 16384 && Number.isInteger(r.height) && r.height > 0 && r.height <= 16384 && r.width * r.height <= 4 * 1024 ** 2);
    const adapter = r.adapterInfo; assert.ok(adapter && typeof adapter === 'object' && !Array.isArray(adapter));
    for (const key of ['vendor', 'architecture', 'device', 'description']) assert.equal(typeof adapter[key], 'string');
    assert.equal(adapter.isFallbackAdapter, false);
    if (run) { same(adapter, reports[0].adapterInfo); same([r.width, r.height, r.timingScope], [reports[0].width, reports[0].height, reports[0].timingScope]); }
    assert.ok(typeof r.timingScope === 'string' && /excludes queue.writeBuffer/.test(r.timingScope));
    finiteArray(r.gpuTimesNs, 64); assert.ok(r.gpuTimesNs.every(v => Number.isSafeInteger(v) && v > 0 && v <= 120e9));
    dense(r.records, 64);
    const records = r.records.map((record, i) => {
      assert.equal(record.frame, i + 1); assert.equal(record.poseId, i >= 32 && i < 48 ? 1 : 0);
      assert.equal(record.rootShift, Math.max(0, Math.min(i + 1 - 16, 16)) * .02);
      finiteArray(record.model, 16); finiteArray(record.cameraPosition, 3);
      assert.ok(Number.isFinite(record.cpuEncodeMs) && record.cpuEncodeMs > 0 && record.cpuEncodeMs <= 120000);
      const s = record.sequence; assert.ok(s && typeof s === 'object');
      same([s.sampleIndex, s.count, s.seed], [i, 64, 0]);
      if (Object.hasOwn(s, 'enabled')) assert.equal(s.enabled, true);
      return { frame: record.frame, poseId: record.poseId, rootShift: record.rootShift, model: record.model,
        cameraPosition: record.cameraPosition, sequence: s, ...(Object.hasOwn(record, 'phase') ? { phase: record.phase } : {}) };
    });
    fingerprints.push(records); if (run) same(records, fingerprints[0]);
    const config = configuration(r); configurations.push(config);
    const frames = Array.from({ length: 56 }, (_, i) => i + 9).filter(f => f !== 32);
    return { label: ['A', 'B', 'A2'][run], ...config, sampleCount: frames.length,
      gpuMedianMs: median(frames.map(f => r.gpuTimesNs[f - 1] / 1e6)), cpuMedianMs: median(frames.map(f => r.records[f - 1].cpuEncodeMs)) };
  });
  same(configurations[0], configurations[2]);
  const capChanged = JSON.stringify(configurations[0].capacity) !== JSON.stringify(configurations[1].capacity);
  const policyChanged = configurations[0].directSolarPolicy !== configurations[1].directSolarPolicy;
  assert.notEqual(capChanged, policyChanged, 'Exactly one scheduling variable must change');
  if (policyChanged) same(configurations.map(c => c.directSolarPolicy), ['always', 'sun-off', 'always']);
  const metrics = field => {
    const referenceMs = (runs[0][field] + runs[2][field]) / 2;
    return { referenceMs, candidateMs: runs[1][field], drift: Math.abs(runs[2][field] - runs[0][field]) / referenceMs, gain: (referenceMs - runs[1][field]) / referenceMs };
  };
  const cpu = metrics('cpuMedianMs'), gpu = metrics('gpuMedianMs');
  return { width: reports[0].width, height: reports[0].height, adapterInfo: { ...reports[0].adapterInfo },
    experiment: capChanged ? 'capacity' : 'direct-solar-elision', sampleFrames: Array.from({ length: 56 }, (_, i) => i + 9).filter(f => f !== 32),
    runs, cpu, gpu, CPURecordingAccepted: cpu.drift <= .1 && cpu.gain > .05,
    gpuSpeedupAccepted: gpu.drift <= .05 && gpu.gain > .05,
    ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
    scope: 'Controlled Lab optical component A/B/A. Frames 1..8 and instrumented frame32 excluded; not game FPS or ordinary/image acceptance.' };
}

async function pinned(directory, name, pin) {
  assert.equal(basename(name), name); assert.ok(!name.includes('\\') && pin && Number.isSafeInteger(pin.bytes) && pin.bytes >= 0);
  assert.match(pin.sha256, /^[a-f0-9]{64}$/);
  const bytes = await readFile(join(directory, name)); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256, name); return bytes;
}
export async function run(args) {
  dense(args, 4); const directories = args.slice(0, 3), output = args[3]; assert.ok(args.every(isAbsolute));
  try { await lstat(output); throw Error('Scheduling report already exists'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const sourceReports = [], reports = [];
  for (const directory of directories) {
    const bytes = await readFile(join(directory, 'report.json')), report = JSON.parse(bytes);
    assert.ok(report.pins && typeof report.pins === 'object' && !Array.isArray(report.pins));
    assert.ok(Object.values(report.pins).reduce((n, p) => n + p.bytes, 0) <= 256 * 1024 ** 2);
    for (const [name, pin] of Object.entries(report.pins)) await pinned(directory, name, pin);
    reports.push(report); sourceReports.push({ directory, bytes: bytes.length, sha256: sha(bytes) });
  }
  const summary = summarizeReports(reports);
  for (let run = 0; run < 3; run++) {
    const raw = await pinned(directories[run], 'gpu-timestamps.bin', reports[run].pins['gpu-timestamps.bin']);
    assert.equal(raw.length, 64 * 256);
    for (let frame = 0; frame < 64; frame++) {
      const start = raw.readBigUInt64LE(frame * 256), end = raw.readBigUInt64LE(frame * 256 + 8);
      assert.ok(end > start && end - start <= 120000000000n);
      assert.equal(Number(end - start), reports[run].gpuTimesNs[frame], 'GPU duration differs from authenticated timestamps');
    }
  }
  const captures = r => Object.keys(r.pins).filter(name => /^frame\d+-(scene|focus|resolved|bvh|uniform)\.bin$|^frame\d+\.png$/.test(name)).sort();
  const names = captures(reports[0]);
  const expected = [1, 16, 32, 48, 64].flatMap(f => [...['scene', 'focus', 'resolved', 'bvh', 'uniform'].map(k => `frame${f}-${k}.bin`), `frame${f}.png`]).sort();
  same(names, expected); same(captures(reports[1]), names); same(captures(reports[2]), names);
  let byteExactComparisons = 0;
  for (const name of names) {
    const a = await pinned(directories[0], name, reports[0].pins[name]);
    for (const i of [1, 2]) { same(await pinned(directories[i], name, reports[i].pins[name]), a); byteExactComparisons++; }
  }
  const toolSourceSha256 = sha(await readFile(new URL(import.meta.url)));
  const result = { ...summary, byteExactComparisons, capturedParityVerified: true, sourceReports, toolSourceSha256 };
  await writeFile(output, JSON.stringify(result, null, 2), { flag: 'wx' }); return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });
