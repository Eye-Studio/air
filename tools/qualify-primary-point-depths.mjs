import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readPrimarySourcePacket, inspectPrimaryRelief } from './primary-source-packet.mjs';
import { comparePrimaryHitGrids } from './compare-primary-hit-grids.mjs';
import { createPointRootQualifier } from '../engine/terrain/point-root-qualification.mjs';

const vector = a => ({ x: a[0], y: a[1], z: a[2] });
const normalize = a => { const n = Math.hypot(...a); if (!(n > 0)) throw Error('Primary ray basis'); return a.map(v => v / n); };
const rayWords = [0, 1, 2, 4, 5, 6, 7, 56, 57, 58, 59, 72, 73, 74, 76, 77, 78, 80, 81, 82, 89, 107];

/** Continuous f64 camera model from submitted f32 coefficients. NOT a bit-exact
 * WGSL ray emulator: GPU normalize/tan/FMA rounding requires a separate check. */
export function reconstructPrimaryRay(uniforms, x, y) {
  if (!Array.isArray(uniforms) || uniforms.length !== 124 || !uniforms.every(Number.isFinite)
    || ![uniforms[0], uniforms[1]].every(n => Number.isSafeInteger(n) && n > 0 && n <= 32768)
    || !(uniforms[7] > 0 && uniforms[7] < 180)
    || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= uniforms[0] || y >= uniforms[1]
    || uniforms[2] !== 0 || uniforms[107] !== 0) throw Error('Primary ray requires unjittered mono coefficients');
  const uv = [(x + .5 - uniforms[0] / 2) / uniforms[1], -(y + .5 - uniforms[1] / 2) / uniforms[1]];
  const forward = normalize(uniforms.slice(72, 75)), right = normalize(uniforms.slice(76, 79)), up = normalize(uniforms.slice(80, 83));
  const scale = Math.tan(uniforms[7] * Math.PI / 360);
  return { origin: vector(uniforms.slice(4, 7)), direction: vector(normalize(forward.map((v, i) => v + uv[0] * scale * right[i] + uv[1] * scale * up[i]))) };
}

export function qualifyPrimaryPointDepths(packet, seed, canonical) {
  const comparison = comparePrimaryHitGrids(seed, canonical);
  if (comparison.invalidSamples || comparison.flagMismatches) throw Error('Primary point qualifier requires valid matching witnesses');
  const { logical: p, logicalSha256, profile } = inspectPrimaryRelief(packet);
  if (profile.version !== 3) throw Error('Continuous pure point qualifier requires v3');
  const uniforms = Array.from(new Float32Array(packet.resources.uniform.buffer.slice(
    packet.resources.uniform.byteOffset, packet.resources.uniform.byteOffset + packet.resources.uniform.byteLength)));
  for (const frame of [seed, canonical]) {
    if (frame.width !== packet.metadata.width || frame.height !== packet.metadata.height
      || frame.view.source !== packet.metadata.view.source) throw Error('Source/grid view extent or capability mismatch');
    for (const i of rayWords) if (uniforms[i] !== frame.view.uniforms[i]) throw Error('Source/grid ray coefficient mismatch: ' + i);
  }
  const d = p[15], frame = p.slice(d + 4, d + 36), samples = p.slice(p[d + 2], p[d + 2] + frame[7] * frame[11]);
  const camera = uniforms.slice(4, 7), center = uniforms.slice(56, 59);
  const qualifier = createPointRootQualifier({ frame, samples, radius: uniforms[89],
    camera: { position: vector(camera), up: vector(normalize(camera.map((v, i) => v - center[i]))), height: uniforms[59] }, version: p[0] });
  const a = seed.stats.bodyDetail.sampleGrid.samples, b = canonical.stats.bodyDetail.sampleGrid.samples;
  const witnesses = [], reasons = {};
  for (let i = 0; i < a.length; i++) {
    const first = a[i], second = b[i];
    if (first.flags !== 1 || second.flags !== 1 || first.distance < 0 || second.distance < 0) {
      reasons['not-pure-body-witness'] = (reasons['not-pure-body-witness'] || 0) + 1; continue;
    }
    const ray = reconstructPrimaryRay(uniforms, first.x, first.y);
    const lo = Math.max(.01, Math.min(first.distance, second.distance) - 4), hi = Math.max(first.distance, second.distance) + 4;
    const result = qualifier.inspect({ ...ray, tRange: [.01, hi], bracket: [lo, hi] });
    if (result.status !== 'continuous-model-candidate') { reasons[result.reason] = (reasons[result.reason] || 0) + 1; continue; }
    witnesses.push({ x: first.x, y: first.y, seed: first.distance, canonical: second.distance, reference: result.distance,
      seedError: first.distance - result.distance, canonicalError: second.distance - result.distance,
      residual: result.residual, rateUpper: result.rateUpper, cells: result.cells, ray });
  }
  const summarize = key => witnesses.length ? {
    minimum: Math.min(...witnesses.map(row => row[key])), maximum: Math.max(...witnesses.map(row => row[key])),
    maximumAbsolute: Math.max(...witnesses.map(row => Math.abs(row[key]))),
    meanAbsolute: witnesses.reduce((sum, row) => sum + Math.abs(row[key]), 0) / witnesses.length,
  } : null;
  return { scope: 'Continuous stored-v3 pure-point hypothesis only; separate source/grid frames, not GPU ray/root/nearest/global/visual acceptance',
    sourceSha256: packet.sha256, logicalSha256, sourceSerial: packet.metadata.serial, gridSerials: [seed.serial, canonical.serial],
    sourceAssociation: 'Matching selected camera coefficients; historical grid source payload identity not captured',
    comparison, qualified: witnesses.length, reasons, seedErrorMeters: summarize('seedError'), canonicalErrorMeters: summarize('canonicalError'), witnesses };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [source, seed, canonical, out] = process.argv.slice(2);
  if (!source || !seed || !canonical || !out) throw Error('Expected source.gz seed.json canonical.json output.json');
  const packet = readPrimarySourcePacket(gunzipSync(await readFile(source)));
  const report = qualifyPrimaryPointDepths(packet, JSON.parse(await readFile(seed, 'utf8')), JSON.parse(await readFile(canonical, 'utf8')));
  await writeFile(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  const { witnesses, ...summary } = report; console.log(JSON.stringify(summary, null, 2));
}
