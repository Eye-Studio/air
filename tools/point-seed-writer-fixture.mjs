import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { createPointSeedWriterWGSL } from '../shaders/webgpu/point-seed-writer.mjs';
import { readPrimarySourcePacket, inspectPrimaryRelief } from './primary-source-packet.mjs';
import { preparePointViewSource } from '../engine/terrain/point-view-qualification.mjs';
import { packPointViewPlanPacket } from '../engine/terrain/point-view-plan-packet.mjs';
import { createPointRootQualifier } from '../engine/terrain/point-root-qualification.mjs';
import { reconstructPrimaryRay } from './qualify-primary-point-depths.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const hash = value => createHash('sha256').update(value).digest('hex');
export async function pointSeedCanonicalSources() {
  const context = { window: {} };
  for (const name of ['global-relief.js', 'ray-pro-gbuffer.js', 'ray-header.js'])
    vm.runInNewContext(await readFile(join(ROOT, 'shaders/webgpu', name), 'utf8'), context);
  const ray = context.window.EngineShaderChunks.webgpuRay;
  return { pointFieldWGSL: ray.createPointHeightFieldWGSL('globalRelief'), globalReliefWGSL: ray.createGlobalReliefWGSL(),
    cameraWGSL: ray.createRayProGBufferCommonWGSL(), coverageWGSL: ray.createCoverageSamplePatternWGSL() };
}
export async function buildPointSeedWriterFixture({ mode = 'valid' } = {}) {
  if (!['valid', 'unknown-plan', 'wrong-source', 'outside-point', 'partial'].includes(mode)) throw Error('Point seed fixture mode');
  const packet = readPrimarySourcePacket(gunzipSync(await readFile(join(ROOT, 'docs/evidence/primary-source-capture-2026-11-03/source-34.airprimary.gz'))));
  const { logical } = inspectPrimaryRelief(packet), d = logical[15], u = packet.metadata.view.uniforms;
  const frame = logical.slice(d + 4, d + 36), samples = logical.slice(logical[d + 2], logical[d + 2] + frame[7] * frame[11]);
  const source = preparePointViewSource({ frame, samples, generation: packet.sha256 });
  const prepared = source.prepareView({ frame, uniforms: u, plannerOptions: { coveragePhases: [0, 1, 2, 3, 4] } });
  let plan = source.packPrepared(prepared, { generation: packet.sha256, frame, uniforms: u });
  if (mode === 'partial') {
    const partial = structuredClone(prepared.plan); partial.leaves[0].result = { status: 'fallback', reason: 'control' };
    plan = packPointViewPlanPacket(partial);
  }
  if (mode === 'unknown-plan') new DataView(plan.data.buffer).setUint32(16, 0, true);
  const relief = logical.slice();
  if (mode === 'wrong-source') relief[0] = 4;
  if (mode === 'outside-point') relief[d + 4] += 1000000;
  const code = createPointSeedWriterWGSL(await pointSeedCanonicalSources());
  const bytes = { uniform: packet.resources.uniform, relief: new Uint8Array(relief.buffer), plan: plan.data };
  const fixture = { schema: 1, code, width: packet.metadata.width, height: packet.metadata.height };
  const receipt = { mode, sourceSha256: packet.sha256, codeSha256: hash(code), codeBytes: Buffer.byteLength(code),
    inputs: Object.fromEntries(Object.entries(bytes).map(([name, value]) => [name, hash(value)])),
    gates: { minimumPositiveFraction: .95, minimumPositiveSamples: 240, maximumSampleDepthErrorMeters: .01, maximumInvalidPixels: 0 } };
  source.close(); return { fixture, receipt, bytes, packet, frame, samples };
}
export function analyzePointSeedWriter(report, built) {
  const { fixture, receipt, packet, frame, samples } = built;
  if (report?.status !== 'COMPLETE' || report.schema !== 1 || report.width !== fixture.width || report.height !== fixture.height
    || ![report.positive, report.unknown, report.invalid].every(n => Number.isInteger(n) && n >= 0)
    || report.positive + report.unknown + report.invalid !== fixture.width * fixture.height
    || !Array.isArray(report.samples) || report.samples.length !== 256) throw Error('Point seed texture completion');
  const errors = [], total = fixture.width * fixture.height;
  if (report.invalid > receipt.gates.maximumInvalidPixels) errors.push('Invalid or poisoned texture pixels');
  let maximumError = 0, compared = 0;
  if (receipt.mode === 'valid') {
    if (report.positive / total < receipt.gates.minimumPositiveFraction) errors.push('Insufficient written surface coverage');
    const u = packet.metadata.view.uniforms, up = u.slice(4, 7).map((v, i) => v - u[56 + i]), length = Math.hypot(...up);
    const vec = a => ({ x: a[0], y: a[1], z: a[2] });
    const qualifier = createPointRootQualifier({ frame, samples, radius: u[89],
      camera: { position: vec(u.slice(4, 7)), up: vec(up.map(v => v / length)), height: u[59] } });
    for (let i = 0; i < report.samples.length; i++) {
      const row = report.samples[i], x = Math.floor((i % 16 + .5) * fixture.width / 16), y = Math.floor((Math.floor(i / 16) + .5) * fixture.height / 16);
      if (row.x !== x || row.y !== y || !Number.isFinite(row.distance)) throw Error('Point seed sample identity');
      if (row.distance <= .01) continue;
      const ray = reconstructPrimaryRay(u, x, y), hi = row.distance + 4;
      const result = qualifier.inspect({ ...ray, tRange: [.01, hi], bracket: [Math.max(.01, row.distance - 4), hi] });
      if (result.status !== 'continuous-model-candidate') { errors.push('Point seed continuous reference unavailable'); continue; }
      maximumError = Math.max(maximumError, Math.abs(row.distance - result.distance)); compared++;
    }
    if (compared < receipt.gates.minimumPositiveSamples || maximumError > receipt.gates.maximumSampleDepthErrorMeters) errors.push('Written depth reference gate');
  } else if (receipt.mode === 'partial') {
    if (!(report.positive > 0 && report.unknown > 0)) errors.push('Partial coverage control lost known/unknown distinction');
  } else if (report.positive !== 0 || report.unknown !== total) errors.push('Unknown control retained stale surface');
  return { ok: errors.length === 0, errors, mode: receipt.mode, positive: report.positive, unknown: report.unknown, invalid: report.invalid,
    compared, maximumSampleDepthErrorMeters: compared ? maximumError : null,
    scope: 'Exact shader wrote rgba32float with sampled continuous depth agreement; no game image, nearest-all-source, startup or FPS acceptance' };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, directory, mode = 'valid'] = process.argv.slice(2);
  const built = await buildPointSeedWriterFixture({ mode });
  if (command === 'generate') {
    await mkdir(directory, { recursive: true });
    for (const [name, bytes] of Object.entries(built.bytes)) await writeFile(join(directory, name + '.bin'), bytes);
    await writeFile(join(directory, 'fixture.json'), JSON.stringify(built.fixture));
    await writeFile(join(directory, 'receipt.json'), JSON.stringify(built.receipt, null, 2)); console.log(JSON.stringify(built.receipt));
  } else if (command === 'verify') {
    if (hash(await readFile(join(directory, 'fixture.json'))) !== hash(JSON.stringify(built.fixture))) throw Error('Point seed executed shader identity');
    for (const [name, bytes] of Object.entries(built.bytes)) if (hash(await readFile(join(directory, name + '.bin'))) !== hash(bytes)) throw Error('Point seed executed input identity');
    const result = analyzePointSeedWriter(JSON.parse(await readFile(join(directory, 'report.json'), 'utf8')), built);
    await writeFile(join(directory, 'analysis.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result)); if (!result.ok) process.exitCode = 1;
  } else throw Error('Expected generate/verify directory [mode]');
}
