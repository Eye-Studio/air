import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPointSmallAngleFixture } from './stage-point-small-angle-qa.mjs';
import { analyzePointSmallAngleRejection } from './analyze-point-small-angle.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const sourcePins = { orbitalLocalDirection: 'c0c28376202746b93603ed1559f83b3b0576045aeb78f0b52f82c24b70d8404d',
  orbitalLocalPoint: '77c836ee0423a25c52bba3f823e2986308458bf8a5f9316be1015a01e8833386',
  orbitalRingTubeRadius: 'f10d9eddd0a6c4e00473b69402da9b0b7c94292ae4791358d203d311a121e27d',
  intersectOrbitalTorus: 'b9993452e00125d44881196e541f205e9f26a2533ddc036ad486b20a3cf2416c' };

// Optimistic CPU-f64 opportunity screen, NOT a runtime blocker certificate.
export function orbitalSlabOpportunity(y0, dy, rawBodyDistance) {
  if (![y0, dy, rawBodyDistance].every(Number.isFinite)) throw TypeError('Finite ray/root required');
  let lo = .05, hi = 5e7;
  if (Math.abs(dy) < 1e-8) {
    if (Math.abs(y0) > 125) return { originalSlabContinues: false, rawBodyCouldReject: false };
  } else {
    const a = (-125 - y0) / dy, b = (125 - y0) / dy;
    lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
  }
  if (lo > hi) return { originalSlabContinues: false, rawBodyCouldReject: false };
  const supported = rawBodyDistance > 0 && rawBodyDistance <= 1e8 && Math.abs(y0) <= 1e8 && Math.abs(dy) <= 2;
  const padding = Math.max(.01, 16 * 2 ** -23 * (Math.abs(y0) + Math.abs(dy * rawBodyDistance)));
  const y1 = y0 + dy * rawBodyDistance;
  const reject = supported && (Math.min(y0, y1) > 125 + padding || Math.max(y0, y1) < -125 - padding);
  return { originalSlabContinues: true, supported, rawBodyCouldReject: reject,
    slabEntry: lo, slabExit: hi, padding, endpointY: y1 };
}

export async function surveyOrbitalBodyBound(directory, compressedReport) {
  const { files, fixture } = await buildPointSmallAngleFixture(directory);
  const raw = gunzipSync(await readFile(compressedReport));
  if (sha(raw) !== 'ba4a55240ddfea0d4bd0dd906aca763fc926c52b0dfdbb7e7d0c998831b161f9') throw Error('Root report identity');
  const report = JSON.parse(raw); analyzePointSmallAngleRejection(report, fixture);
  const l = await loadRayTransport('specular');
  for (const [name, expected] of Object.entries(sourcePins))
    if (sha(l.window.EngineWgslModuleSelector.functionRange(l.source, name).text) !== expected) throw Error('Orbital source drift: ' + name);
  if (!l.source.includes('const ORBITAL_TUBE_MAX_RANGE: f32 = 50000000.0;')) throw Error('Orbital maximum changed');
  const floats = b => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const uniforms = floats(files['uniforms.bin']), rays = floats(files['rays-control.bin']);
  const roots = new Float32Array(Uint32Array.from(report.numericWords[0]).buffer);
  const counts = { rows: 5052, rawBodyHits: 0, originalSlabRejects: 0, originalSlabContinues: 0,
    rawBodyCouldReject: 0, supportedSurvivors: 0, unsupportedSurvivors: 0 };
  const examples = [];
  for (let row = 0; row < counts.rows; row++) {
    const at = row * 8, t = roots[at]; counts.rawBodyHits += Number(t > 0);
    const result = orbitalSlabOpportunity(rays[at + 1] - uniforms[5] + uniforms[103], rays[at + 5], t);
    if (!result.originalSlabContinues) { counts.originalSlabRejects++; continue; }
    counts.originalSlabContinues++;
    if (result.rawBodyCouldReject) {
      counts.rawBodyCouldReject++;
      if (examples.length < 8) examples.push({ row, rawBodyDistance: t, ...result });
    } else if (result.supported) counts.supportedSurvivors++;
    else counts.unsupportedSurvivors++;
  }
  return { schema: 1, scope: 'CPU-f64 optimistic raw-root/slab opportunity; NOT actual admitted SceneTrace blockers or cost',
    inputHashes: { uniforms: fixture.files['uniforms.bin'], rays: fixture.files['rays-control.bin'],
      rootsReport: sha(raw), canonicalRootSource: fixture.files['control-numeric.wgsl'] }, sourcePins, counts, examples,
    limits: ['Raw terrain roots may be masked/replaced by actual body admission; never upload them as runtime blockers',
      'Original cylinder/annulus bounds may reject rays still passing this slab census',
      'No torus or hoop solves, actual GPU exclusions, whole output equivalence, cost or FPS measured',
      'Do not shorten surviving orbital solver brackets or change strict hit ownership/ties',
      'Historical local-hit slab guard c50149ccb was cost-rejected; only additional body-informed ownership is a new lead'] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [input, report, output] = process.argv.slice(2);
  if (![input, report, output].every(p => p && path.isAbsolute(p))) throw Error('Absolute pinned inputs/root-report/new-output required');
  const result = await surveyOrbitalBodyBound(input, report);
  await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(result, null, 2));
}
