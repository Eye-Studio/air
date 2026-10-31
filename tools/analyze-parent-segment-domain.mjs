import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { decodeTransportWorkload, extractSpecularTileRays } from './candidates/transport-workload-binary.mjs';
import { boundParentSegment, pointLongitudeOutsideSegment } from './candidates/parent-segment-domain.mjs';
import { buildHeightRangePyramid } from '../engine/terrain/height-range-pyramid.mjs';
import { prepareHeightRangeQuery } from '../engine/terrain/height-range-query.mjs';

const [capturePath, rowsPath, reportPath, ...extra] = process.argv.slice(2);
if (!capturePath || !rowsPath || !reportPath || extra.length) throw Error('Expected raw capture, actual rows, new report path');
const bytes = await readFile(resolve(capturePath));
if (bytes.length > 128 * 1024 * 1024) throw Error('Capture budget');
const sha = createHash('sha256').update(bytes).digest('hex');
const capture = await decodeTransportWorkload(bytes);
const rows = JSON.parse(await readFile(resolve(rowsPath), 'utf8'));
const { rays } = extractSpecularTileRays({ scratch: capture.sections.scratch,
  tile: capture.sections.tile, manifest: capture.metadata.manifest });
if (rows.workloadSHA256 !== sha || rows.words?.length !== rays.length / 2
  || rows.words.some(v => !Number.isInteger(v) || v < 0 || v > 0xffffffff)) throw Error('Captured generation/rows mismatch');
const values = words => new Float32Array(Uint32Array.from(words).buffer);
const output = values(rows.words);
const floats = section => new Float32Array(section.buffer.slice(section.byteOffset, section.byteOffset + section.byteLength));
const relief = floats(capture.sections.relief), u = floats(capture.sections.uniforms);
const descriptor = relief[15];
if (relief[0] !== 3 || relief[descriptor] !== 1 || relief[9] !== 2332816
  || relief[10] !== 602 || relief.length !== descriptor + 40 + 513 * 513) throw Error('Expected actual single-point/fine602 generation');
const query = prepareHeightRangeQuery(buildHeightRangePyramid(relief.slice(relief[9], relief[9] + 602 * 602), 602, 602), 602, 602);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const norm = a => Math.hypot(...a);
const plus = (a, b, t = 1) => a.map((v, i) => v + b[i] * t);
const camera = Array.from(u.slice(4, 7)), center = Array.from(u.slice(56, 59));
const radius = u[89], cameraHeight = u[59];
const up = camera.map((v, i) => v - center[i]);
const length = norm(up), cameraBody = up.map(v => v / length * (radius + cameraHeight));
const bodyPosition = p => p.map((v, i) => cameraBody[i] + v - camera[i]);
const ball = { center: bodyPosition(Array.from(relief.slice(descriptor + 4, descriptor + 7))), radius: relief[descriptor + 36] + 2 };
const frame = { anchor: ball.center, east: Array.from(relief.slice(descriptor + 8, descriptor + 11)),
  north: Array.from(relief.slice(descriptor + 12, descriptor + 15)), up: Array.from(relief.slice(descriptor + 16, descriptor + 19)),
  anchorRadius: relief[descriptor + 7], sinLatitude: relief[descriptor + 24], cosLatitude: relief[descriptor + 25],
  gridOriginX: relief[descriptor + 20], gridScaleX: relief[descriptor + 22], width: relief[descriptor + 11],
  positionErrorMetres: 2 };
const outsidePoint = (start, end) => {
  if (pointLongitudeOutsideSegment({ ...frame, start, end })) return true;
  const delta = end.map((v, i) => v - start[i]), q = start.map((v, i) => v - ball.center[i]);
  const vv = dot(delta, delta), t = vv ? Math.max(0, Math.min(1, -dot(q, delta) / vv)) : 0;
  return norm(plus(q, delta, t)) > ball.radius + 2 + 256 * Number.EPSILON
    * Math.max(radius, norm(start), norm(end), norm(ball.center));
};
const sphereExit = (origin, direction, sphereCenter, r) => {
  const q = origin.map((v, i) => v - sphereCenter[i]);
  const a = dot(direction, direction), b = dot(q, direction), c = dot(q, q) - r * r;
  const discriminant = b * b - a * c;
  return discriminant < 0 ? null : (-b + Math.sqrt(discriminant)) / a;
};
const cases = [], totals = { rays: rays.length / 8, longMisses: 0, intervals: 0,
  domainRejected: 0, heightBandRejected: 0, enclosedOutsideBand: 0, nodeVisits: 0,
  hitAfterSuffixContradictions: 0 };
for (let index = 0; index < totals.rays; index++) {
  const root = output[index * 4], count = output[index * 4 + 1];
  if (!Number.isFinite(root) || !Number.isInteger(count) || count < 0 || output[index * 4 + 3] !== 1234) throw Error('Uninitialized actual rows');
  const origin = bodyPosition(Array.from(rays.slice(index * 8, index * 8 + 3)));
  const direction = Array.from(rays.slice(index * 8 + 4, index * 8 + 7));
  const endT = sphereExit(origin, direction, [0, 0, 0], radius + relief[5]);
  const ballExit = sphereExit(origin, direction, ball.center, ball.radius);
  const ballStartT = Math.max(0.01, (ballExit ?? 0) + 8);
  let startT = ballStartT;
  const longMiss = root < 0 && count > 128;
  if (longMiss) totals.longMisses++;
  if (!(endT > 0.01)) continue;
  const segmentEnd = plus(origin, direction, endT);
  // One-dimensional support admission only, not terrain intersection. The
  // predicate excludes a complete suffix; a shorter suffix retains exclusion.
  if (outsidePoint(segmentEnd, segmentEnd)) {
    let lo = 0.01, hi = endT;
    for (let iteration = 0; iteration < 28; iteration++) {
      const mid = (lo + hi) / 2;
      if (outsidePoint(plus(origin, direction, mid), segmentEnd)) hi = mid;
      else lo = mid;
    }
    startT = Math.min(startT, hi + 0.01);
  }
  if (!(endT > startT)) continue;
  // This is a suffix-domain diagnostic. Never replace the preceding query or
  // infer that its canonical march has reached this suffix before exhaustion.
  const stack = [[startT, endT]], budget = longMiss ? 31 : 1;
  let visited = 0, rejected = '', valid = true, logicalNodes = 0;
  while (stack.length) {
    const [lo, hi] = stack.pop();
    visited++; totals.intervals++;
    const envelope = boundParentSegment({ start: plus(origin, direction, lo), end: plus(origin, direction, hi),
      radius, west: -180 + relief[11] * 5, north: 90 - relief[12] * 5,
      positionErrorMetres: 2 });
    if (!envelope || !outsidePoint(plus(origin, direction, lo), plus(origin, direction, hi))) {
      totals.domainRejected++; rejected = 'domain'; valid = false; break;
    }
    const range = query(envelope.cells);
    logicalNodes += range.visitedNodes; totals.nodeVisits += range.visitedNodes;
    const tolerance = Math.max(0.05, hi * 1e-6);
    if (envelope.minAltitude > range.max + tolerance + 0.01) continue;
    if (visited + stack.length + 2 > budget) {
      totals.heightBandRejected++; rejected = 'height-band-or-budget'; valid = false; break;
    }
    const middle = (lo + hi) / 2;
    stack.push([middle, hi], [lo, middle]);
  }
  if (valid) {
    totals.enclosedOutsideBand++;
    if (root >= startT && root <= endT) totals.hitAfterSuffixContradictions++;
  }
  if (longMiss) cases.push({ index, root, canonicalQueries: count, startT, ballStartT, endT,
    intervals: visited, nodeVisits: logicalNodes, enclosedOutsideBand: valid, rejected });
}
const report = { schema: 1, scope: 'Float64 suffix-domain coverage only. Not a portable f32 certificate, GPU traversal, root-equivalence, saved-query or FPS result.',
  workloadSHA256: sha, captureFrame: capture.metadata.frameSerial,
  captureRevision: capture.metadata.buildInfo.revision, positionErrorMetres: 2,
  maxIntervalVisitsLongMiss: 31, maxIntervalVisitsOther: 1,
  sourceSHA256: Object.fromEntries(await Promise.all([
    ['analyzer', new URL(import.meta.url)], ['geometry', new URL('./candidates/parent-segment-domain.mjs', import.meta.url)],
  ].map(async ([name, url]) => [name, createHash('sha256').update(await readFile(url)).digest('hex')]))),
  radius, cameraHeight, totals, longMissSuffixCases: cases };
await writeFile(resolve(reportPath), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ scope: report.scope, totals, longMissSuffixCases: cases.length,
  enclosedLongMissSuffixes: cases.filter(v => v.enclosedOutsideBand).length }));
if (totals.hitAfterSuffixContradictions) process.exitCode = 1;
