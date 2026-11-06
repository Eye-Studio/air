import { readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { capturedWorldHeightSupport } from './captured-world-height-support.mjs';
import { coverReliefRayNumerically } from './relief-segment-cover.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pins = { 'queries.bin': '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d',
  'root.bin': '0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36',
  'countedRoot-stats.bin': 'c986f613fe74cff3ed06d7a971338cc016d8f8aa4f545266159e58ce130938bb' };

/** One fixed CPU cohort; never authorizes production rejection. */
export function probeCapturedSegmentCover(capturePath) {
  const stat = statSync(capturePath);
  check(stat.isFile() && stat.size > 16 && stat.size <= 512 * 1024 * 1024, 'Bounded original capture required');
  const capture = readFileSync(capturePath), owned = capturedWorldHeightSupport(capture), model = owned.model;
  const metadataBytes = capture.readUInt32LE(8), metadata = JSON.parse(capture.subarray(16, 16 + metadataBytes));
  const field = metadata.inputs.find(resource => resource.id === 'group0:18').parts[0];
  const globalMaxHeight = capture.readFloatLE(16 + metadataBytes + field.offset + 5 * 4);
  check(Number.isFinite(globalMaxHeight) && globalMaxHeight <= 10000 && globalMaxHeight >= 0, 'Bounded captured global ceiling required');
  const buffers = Object.fromEntries(Object.entries(pins).map(([name, pin]) => {
    const bytes = gunzipSync(readFileSync(new URL(`../docs/evidence/relief-query-counters-20261106/${name}.gz`, import.meta.url)),
      { maxOutputLength: 1024 * 1024 });
    check(sha(bytes) === pin, `Pinned ${name} required`); return [name, bytes];
  }));
  const up = model.frame.cameraPosition.map((v, i) => v - model.frame.bodyCenter[i]), length = Math.hypot(...up);
  for (let i = 0; i < 3; i++) up[i] /= length;
  const queries = buffers['queries.bin'], roots = buffers['root.bin'], stats = buffers['countedRoot-stats.bin'];
  const rows = Array.from({ length: roots.length / 4 }, (_, index) => {
    const origin = [0, 4, 8].map(k => queries.readFloatLE(index * 32 + k));
    const direction = [16, 20, 24].map(k => queries.readFloatLE(index * 32 + k));
    return { index, origin, direction, root: roots.readFloatLE(index * 4), steps: stats.readUInt32LE(index * 16 + 4),
      radialDot: direction.reduce((sum, v, i) => sum + v * up[i], 0) };
  }).sort((a, b) => b.steps - a.steps || a.index - b.index);
  const cohort = [...rows.filter(row => row.root < 0 && row.radialDot >= 0).slice(0, 8),
    ...rows.filter(row => row.root > 0).slice(0, 4)];
  const start = performance.now();
  const results = cohort.map(row => {
    const bodyOrigin = row.origin.map((v, i) => v - model.frame.cameraPosition[i] + up[i] * (model.frame.radius + model.frame.cameraHeight));
    const a = row.direction.reduce((sum, v) => sum + v * v, 0);
    const b = bodyOrigin.reduce((sum, v, i) => sum + v * row.direction[i], 0);
    const c = bodyOrigin.reduce((sum, v) => sum + v * v, 0) - (model.frame.radius + globalMaxHeight) ** 2;
    const discriminant = b * b - a * c;
    check(a > 0 && c < 0 && discriminant >= 0, 'Selected ray must start inside the captured outer shell');
    const maximumT = b >= 0 ? -c / (Math.sqrt(discriminant) + b) : (-b + Math.sqrt(discriminant)) / a;
    check(Number.isFinite(maximumT) && maximumT > 0, 'Finite shell exit required');
    const ray = { origin: row.origin, direction: row.direction, minimumT: 0, maximumT };
    return { index: row.index, expectedRoot: row.root, canonicalSteps: row.steps, radialDot: row.radialDot,
      ray, cover: coverReliefRayNumerically(model, ray, { maxQueries: 511, maxDepth: 24, minWorldLength: 0.01 }) };
  });
  return { scope: 'CPU composed-source numerical coverage only; not rounded GPU clearance or runtime cost',
    captureSha256: owned.captureSha256, frameSha256: model.frameSha256, logicalSha256: model.logicalSha256,
    inputPins: pins, globalMaxHeight, selection: 'eight longest outward misses, four longest positive hits; stable query-index ties',
    sourceWorkLimitPerQuery: 8192, results, queryWallMs: performance.now() - start,
    canRejectRay: false, performanceAccepted: false, fullSceneAccepted: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.argv.length === 4 && !existsSync(process.argv[3]), 'Usage: ORIGINAL.airspc FRESH_OUTPUT.json');
  const report = probeCapturedSegmentCover(process.argv[2]);
  writeFileSync(process.argv[3], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ queryWallMs: report.queryWallMs,
    rays: report.results.map(r => ({ index: r.index, root: r.expectedRoot, steps: r.canonicalSteps,
      covered: r.cover.numericallyPositiveCover, queries: r.cover.queriedNodes })) }));
}
