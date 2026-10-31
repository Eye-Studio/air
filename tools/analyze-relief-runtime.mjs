import { readFile, writeFile, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import jpeg from 'jpeg-js';

const MODES = ['candidate1', 'full', 'candidate2'];
const VIEW = Object.freeze({ width: 1577, height: 1119 });
const ROI = Object.freeze({ x: 0, y: 310, width: 847, height: 777 });
const EXPAND = 'specular-stage-specularExpand', SOLAR = 'specular-stage-specularSolarLighting';
const REQUIRED = ['pro-trace', 'direct-tiled-light-transport', 'glass-tiled-light-transport', 'pro-atmosphere', EXPAND, SOLAR];
export { clocks as validateClockObservations, diff as compareFixedDisplayRoi, publishedPacket as validatePublishedReliefPacket };
function options(revision, capability, expectedPacketVersion = 3) {
  if (typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision)
      || typeof capability !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(capability) || capability === 'full') {
    throw TypeError('Exact source revision and non-full candidate capability required');
  }
  if (expectedPacketVersion !== 3 && expectedPacketVersion !== 4) throw TypeError('Expected packet version must be 3 or 4');
}
function metric(value, positive, label) {
  if (value?.count !== 120 || !Number.isFinite(value.median) || !Number.isFinite(value.p95)
      || value.median < 0 || positive && value.median === 0 || value.p95 < value.median) {
    throw Error('Incomplete GPU metric: ' + label);
  }
}
function clocks(text, mode) {
  if (typeof text !== 'string') throw Error('Clock CSV required');
  const rows = text.trim().split(/\r?\n/).map(line => line.split(',').map(v => v.trim()));
  if (rows.length !== 30 || rows.some(row => row.length !== 6)) throw Error('Incomplete clock observations');
  const number = (value, suffix, positive) => {
    if (!value.endsWith(suffix)) throw Error('Invalid clock units');
    const raw = value.slice(0, -suffix.length).trim();
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) throw Error('Invalid clock number');
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || positive && n === 0) throw Error('Invalid clock number');
    return n;
  };
  const parsed = rows.map(row => {
    if (!/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(row[0]) || !/^P\d{1,2}$/.test(row[1])) {
      throw Error('Invalid clock timestamp/P-state');
    }
    const graphics = number(row[2], 'MHz', true), memory = number(row[3], 'MHz', true);
    const power = number(row[4], 'W', false), utilization = number(row[5], '%', false);
    if (utilization > 100) throw Error('Invalid clock utilization');
    return { graphics, memory, power, utilization };
  });
  return { mode, samples: 30, pstates: [...new Set(rows.map(row => row[1]))],
    graphicsMHz: [...new Set(parsed.map(row => row.graphics))], memoryMHz: [...new Set(parsed.map(row => row.memory))],
    scope: 'Separate unlocked-clock observations, not synchronized per GPU frame or an FPS measurement' };
}
function publishedPacket(host, expected, expectedPacketVersion) {
  if (!Array.isArray(host.events)) throw Error('Packet publication events required');
  let first = 0;
  for (let i = 0; i < host.events.length; i++) if (host.events[i]?.event === 'created') first = i + 1;
  let pending = null, committed = null;
  for (const event of host.events.slice(first)) {
    if (event?.event === 'packet-prepare') {
      if (pending || (event.version !== 3 && !(expectedPacketVersion === 4 && event.version === 4))
          || committed?.version === 4 && event.version !== 4
          || !Number.isInteger(event.fine) || event.fine <= 0
          || !Number.isInteger(event.point) || event.point <= event.fine) throw Error('Invalid packet prepare/version downgrade');
      pending = event;
    } else if (event?.event === 'packet-commit') {
      if (!pending || event.source?.current !== expected
          || pending.owner !== undefined && event.owner !== pending.owner) throw Error('Unmatched packet commit');
      committed = { version: pending.version, fine: pending.fine, point: pending.point }; pending = null;
    } else if (['packet-rollback', 'dispose', 'disposed'].includes(event?.event)) throw Error('Packet/owner retired or rolled back');
  }
  if (pending || committed?.version !== expectedPacketVersion) throw Error(`Committed final v${expectedPacketVersion} fine/point packet required`);
  return committed;
}
function diff(a, b) {
  let max = 0, sum = 0, nonzero = 0, components = 0;
  for (let y = ROI.y; y < ROI.y + ROI.height; y++) for (let x = ROI.x; x < ROI.x + ROI.width; x++) {
    for (let c = 0; c < 3; c++) {
      const index = (y * VIEW.width + x) * 4 + c, delta = Math.abs(a.data[index] - b.data[index]);
      max = Math.max(max, delta); sum += delta; nonzero += Number(delta !== 0); components++;
    }
  }
  return { max, mean: sum / components, nonzero, components };
}

/** Pure analysis of decoded images and captured data; never infers foreground FPS. */
export function analyzeReliefRuntime({ sourceRevision, candidateCapability, runs, expectedPacketVersion = 3 }) {
  options(sourceRevision, candidateCapability, expectedPacketVersion);
  if (!Array.isArray(runs) || runs.length !== 3) throw Error('Three ordered runtime modes required');
  const packets = [], clockObservations = [];
  for (let i = 0; i < 3; i++) {
    const run = runs[i], report = run?.report, snapshot = report?.snapshot, state = run?.state, host = state?.host;
    const expected = i === 1 ? 'full' : candidateCapability;
    if (run?.mode !== MODES[i]) throw Error('Runtime mode order mismatch');
    if (report?.frames !== 240 || !snapshot || snapshot.gpuCapability?.available !== true
        || snapshot.gpuPassTruncated !== false
        || ['fgSkipCount', 'throttledCount', 'backgroundSkipCount', 'uploadBusyCount'].some(key => snapshot[key] !== 0)) {
      throw Error('Incomplete GPU samples/skips');
    }
    metric(snapshot.gpuFrame, true, 'frame');
    for (const id of REQUIRED) metric(snapshot.gpuPasses?.[id], true, id);
    if (state?.sourceRevision !== sourceRevision || host?.current?.current !== expected
        || !Array.isArray(host?.errors) || host.errors.length || host.generatedFrames !== 0
        || !Number.isInteger(host.realFrames) || host.realFrames < 240
        || host.reflections?.base !== 'ready' || host.reflections.atmosphereReady !== true) {
      throw Error('Source/state/readiness mismatch');
    }
    for (const value of [host.current.error, host.reflections.baseError, host.reflections.glossyError,
      host.reflections.indirectError, host.reflections.clouds?.error, host.transmission?.error]) {
      if (value !== undefined && value !== null) throw Error('Host preparation error');
    }
    if (!Array.isArray(state.logs) || state.logs.some(row => !row || typeof row.level !== 'string' || row.level.toLowerCase() === 'error')) {
      throw Error('Captured console error/missing logs');
    }
    const image = run.image;
    if (image?.width !== VIEW.width || image.height !== VIEW.height
        || !(image.data instanceof Uint8Array || image.data instanceof Uint8ClampedArray)
        || image.data.length !== VIEW.width * VIEW.height * 4) throw Error('Unmatched presentation dimensions/data');
    if (state.viewport !== undefined && (state.viewport?.width !== VIEW.width || state.viewport?.height !== VIEW.height)) {
      throw Error('Unmatched viewport');
    }
    if (expectedPacketVersion === 4 && (typeof state.dom !== 'string' || !state.dom.includes('camera-point=active'))) {
      throw Error('Final v4 requires active camera-point DOM evidence');
    }
    packets.push(publishedPacket(host, expected, expectedPacketVersion));
    clockObservations.push(clocks(run.clocks, run.mode));
  }
  if (packets.some(p => p.fine !== packets[0].fine || p.point !== packets[0].point)) throw Error('Unmatched fine/point packet offsets');
  const images = runs.map(r => r.image), reports = runs.map(r => r.report.snapshot);
  const gpuMedianMs = reports.map(r => r.gpuFrame.median), gpuP95Ms = reports.map(r => r.gpuFrame.p95);
  const expandMs = reports.map(r => r.gpuPasses[EXPAND].median), solarMs = reports.map(r => r.gpuPasses[SOLAR].median);
  const reduction = values => [0, 2].map(i => (1 - values[i] / values[1]) * 100);
  const fullVsCandidate1 = diff(images[0], images[1]), candidate2VsCandidate1 = diff(images[0], images[2]);
  const fullVsCandidate2 = diff(images[2], images[1]);
  const costAdmission = { medianRatioLimit: 1.02, p95RatioLimit: 1.05,
    medianPass: [0, 2].every(i => gpuMedianMs[i] <= gpuMedianMs[1] * 1.02),
    p95Pass: [0, 2].every(i => gpuP95Ms[i] <= gpuP95Ms[1] * 1.05) };
  const status = [fullVsCandidate1, candidate2VsCandidate1, fullVsCandidate2].some(d => d.nonzero)
    ? 'FAILimage' : costAdmission.medianPass && costAdmission.p95Pass ? 'PASS' : 'FAILcost';
  return { schema: 1, status, costAdmission,
    sourceRevision, candidateCapability, expectedPacketVersion, modes: [...MODES], viewport: { ...VIEW }, packet: packets[0],
    framesPerMode: 240, gpuSamplesPerMode: 120, requiredPasses: [...REQUIRED],
    gpuMedianMs, gpuP95Ms, reductionPercent: reduction(gpuMedianMs), p95ReductionPercent: reduction(gpuP95Ms),
    expandMs, solarMs, expandReductionPercent: reduction(expandMs), solarReductionPercent: reduction(solarMs),
    roi: { ...ROI }, fullVsCandidate1, candidate2VsCandidate1, fullVsCandidate2, clocks: clockObservations,
    scope: 'Matched fixed whole-encoder GPU timestamps and decoded display RGB only; NOT foreground FPS or paired cold compilation. PASS includes the declared 2% median/5% p95 non-regression bounds in both reversals, not universal production admission.',
    limits: 'JPEG display comparison is not lossless HDR/radiance equivalence. Clocks are unlocked and sampled separately. Moving, cloud, stereo, native, public and ordinary startup gates remain separate.' };
}

async function bounded(path, limit) {
  const info = await stat(path);
  if (!info.isFile() || info.size > limit) throw Error('Runtime evidence file budget');
  const bytes = await readFile(path);
  if (bytes.length !== info.size) throw Error('Runtime evidence file changed during read');
  return bytes;
}
export async function analyzeReliefRuntimeDirectory(directory, sourceRevision, candidateCapability, expectedPacketVersion = 3) {
  options(sourceRevision, candidateCapability, expectedPacketVersion);
  const dir = resolve(directory), runs = [];
  for (const mode of MODES) {
    const load = (suffix, limit) => bounded(join(dir, mode + suffix), limit);
    runs.push({ mode,
      report: JSON.parse(await load('-report.json', 16 * 1024 * 1024)),
      state: JSON.parse(await load('-state.json', 16 * 1024 * 1024)),
      image: jpeg.decode(await load('.jpg', 32 * 1024 * 1024), { useTArray: true, maxResolutionInMP: 4, maxMemoryUsageInMB: 64 }),
      clocks: (await load('-clocks.csv', 64 * 1024)).toString('utf8') });
  }
  const result = analyzeReliefRuntime({ sourceRevision, candidateCapability, runs, expectedPacketVersion });
  await writeFile(join(dir, 'relief-runtime-analysis.json'), JSON.stringify(result, null, 2));
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [directory, revision, capability, version, ...extra] = process.argv.slice(2);
  if (!directory || !revision || !capability || extra.length) throw Error('Usage: analyze-relief-runtime.mjs <directory> <sourceRevision> <candidateCapability> [expectedPacketVersion=3]');
  if (version !== undefined && version !== '3' && version !== '4') throw TypeError('Expected packet version must be 3 or 4');
  const result = await analyzeReliefRuntimeDirectory(directory, revision, capability, version === undefined ? 3 : Number(version));
  console.log(JSON.stringify(result));
  if (result.status !== 'PASS') process.exitCode = 1;
}
