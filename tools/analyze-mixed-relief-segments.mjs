import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { decodeTransportWorkload, extractSpecularTileRays } from './candidates/transport-workload-binary.mjs';
import { boundParentSegment } from './candidates/parent-segment-domain.mjs';
import { boundPointSegmentCoordinates } from './candidates/point-segment-domain.mjs';
import { buildHeightRangePyramid } from '../engine/terrain/height-range-pyramid.mjs';
import { prepareHeightRangeQuery } from '../engine/terrain/height-range-query.mjs';
import { boundBilinearHeightRange, boundPointField, classifyPointFieldInterval } from '../engine/terrain/point-field-range.mjs';

const [capturePath, rowsPath, tracePath, reportPath, queryMode = 'exact', ...extra] = process.argv.slice(2);
if (!capturePath || !rowsPath || !tracePath || !reportPath || extra.length || !['exact', 'ancestor'].includes(queryMode)) throw Error('Expected raw capture, rows, explicit trace, new report path, optional exact/ancestor query');
const bytes = await readFile(resolve(capturePath));
if (bytes.length > 128 * 1024 * 1024) throw Error('Capture budget');
const sha = createHash('sha256').update(bytes).digest('hex');
const capture = await decodeTransportWorkload(bytes);
const rows = JSON.parse(await readFile(resolve(rowsPath), 'utf8'));
const trace = JSON.parse(await readFile(resolve(tracePath), 'utf8'));
const { rays } = extractSpecularTileRays({ scratch: capture.sections.scratch,
  tile: capture.sections.tile, manifest: capture.metadata.manifest });
const wordsOk = a => Array.isArray(a) && Array.from({ length: a.length }, (_, i) => i)
  .every(i => Object.hasOwn(a, i) && Number.isInteger(a[i]) && a[i] >= 0 && a[i] <= 0xffffffff);
if (sha !== 'be166a56f1b46fa4d003b3f6104922f18708de519b42d69f59fc8885a7fbaf48'
  || rows.workloadSHA256 !== sha || trace.workloadSHA256 !== sha
  || rows.words?.length !== rays.length / 2 || !wordsOk(rows.words)
  || trace.trace?.rowsPerRay !== 4100 || trace.trace.indices?.length !== 4
  || ![280, 423, 571, 580].every((index, i) => trace.trace.indices[i] === index)
  || !wordsOk(trace.words) || trace.words.length !== 16
  || trace.traceWords?.length !== 4 * 4100 * 4 || !wordsOk(trace.traceWords)) throw Error('Frozen actual capture/trace contract');
const floats = section => new Float32Array(section.buffer.slice(section.byteOffset, section.byteOffset + section.byteLength));
const relief = floats(capture.sections.relief), u = floats(capture.sections.uniforms);
const recorded = new Float32Array(Uint32Array.from(trace.traceWords).buffer);
const d = relief[15], width = relief[d + 11], height = relief[d + 15], pointOffset = relief[d + 2];
if (relief[0] !== 3 || relief[d] !== 1 || width !== 513 || height !== 513
  || relief[9] !== 2332816 || relief[10] !== 602) throw Error('Expected actual v3/parent1/fine602/point513');
const parentSamples = relief.slice(relief[9], relief[9] + 602 * 602);
const pointSamples = relief.slice(pointOffset, pointOffset + width * height);
const parentPyramid = buildHeightRangePyramid(parentSamples, 602, 602);
const pointPyramid = buildHeightRangePyramid(pointSamples, width, height);
function prepareQuery(pyramid, width, height) {
  const query = prepareHeightRangeQuery(pyramid, width, height);
  return queryMode === 'exact' ? query : query.ancestor;
}
const parentQuery = prepareQuery(parentPyramid, 602, 602);
const pointQuery = prepareQuery(pointPyramid, width, height);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const plus = (a, b, t = 1) => a.map((v, i) => v + b[i] * t);
const camera = Array.from(u.slice(4, 7)), bodyCenter = Array.from(u.slice(56, 59)), radius = u[89];
const rawUp = camera.map((v, i) => v - bodyCenter[i]);
const cameraBody = rawUp.map(v => v / Math.hypot(...rawUp) * (radius + u[59]));
const bodyPosition = p => p.map((v, i) => cameraBody[i] + v - camera[i]);
const frame = { anchor: bodyPosition(Array.from(relief.slice(d + 4, d + 7))),
  anchorRadius: relief[d + 7], east: Array.from(relief.slice(d + 8, d + 11)),
  north: Array.from(relief.slice(d + 12, d + 15)), up: Array.from(relief.slice(d + 16, d + 19)),
  gridOrigin: Array.from(relief.slice(d + 20, d + 22)), gridScale: Array.from(relief.slice(d + 22, d + 24)),
  sinLatitude: relief[d + 24], cosLatitude: relief[d + 25] };
const smooth = v => { v = Math.max(0, Math.min(1, v)); return v * v * (3 - 2 * v); };
const f32Range = (a, b) => [Math.fround(a - Math.abs(a) * 2 ** -22 - 1e-7),
  Math.fround(b + Math.abs(b) * 2 ** -22 + 1e-7)];
function weightRange(range, last) {
  const edge = v => Math.min(v, last - v);
  const lo = Math.min(edge(range[0]), edge(range[1]));
  const hi = range[0] <= last / 2 && range[1] >= last / 2 ? last / 2 : Math.max(edge(range[0]), edge(range[1]));
  return [smooth(lo / relief[d + 19]), smooth(hi / relief[d + 19])];
}
function actorRange(coords) {
  const lastX = width - 1, lastY = height - 1;
  if (coords.x[1] < 0 || coords.x[0] > lastX || coords.y[1] < 0 || coords.y[0] > lastY) {
    return { nodes: 0, height: [0, 0], weight: [0, 0] };
  }
  const cell = (a, last) => [Math.min(last - 1, Math.floor(Math.max(0, a[0]))),
    Math.min(last, Math.floor(Math.min(last, a[1])) + 1)];
  const x = cell(coords.x, lastX), y = cell(coords.y, lastY);
  const samples = pointQuery({ minX: x[0], maxX: x[1], minY: y[0], maxY: y[1] });
  const wx = weightRange(coords.x, lastX), wy = weightRange(coords.y, lastY);
  const weight = [Math.max(0, Math.fround(wx[0] * wy[0] - 3e-6)),
    Math.min(1, Math.fround(wx[1] * wy[1] + 3e-6))];
  const outside = coords.x[0] < 0 || coords.x[1] > lastX || coords.y[0] < 0 || coords.y[1] > lastY;
  return { nodes: samples.visitedNodes, weight,
    height: boundBilinearHeightRange([outside ? Math.min(0, samples.min) : samples.min,
      outside ? Math.max(0, samples.max) : samples.max]) };
}
function bilinear(samples, n, x, y) {
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j;
  const right = Math.min(n - 1, i + 1), bottom = Math.min(n - 1, j + 1);
  return (samples[j * n + i] * (1 - a) + samples[j * n + right] * a) * (1 - b)
    + (samples[bottom * n + i] * (1 - a) + samples[bottom * n + right] * a) * b;
}
function witness(pos) {
  const norm = Math.hypot(...pos), lat = Math.asin(pos[1] / norm) * 180 / Math.PI;
  const lon = Math.atan2(pos[0], pos[2]) * 180 / Math.PI;
  const east = ((lon + 180 - relief[11] * 5) % 360 + 360) % 360;
  const parent = bilinear(parentSamples, 602, east * 60 + 0.5, (90 - relief[12] * 5 - lat) * 60 + 0.5);
  const q = pos.map((v, i) => v - frame.anchor[i]);
  const x = dot(q, frame.east), y = dot(q, frame.north), z = frame.anchorRadius + dot(q, frame.up);
  const h = frame.cosLatitude * z - frame.sinLatitude * y;
  if (!(h > 0)) return norm - radius - parent;
  const correction = x * x / (Math.hypot(h, x) + h);
  const cx = frame.gridOrigin[0] + Math.atan2(x, h) * frame.gridScale[0];
  const cy = frame.gridOrigin[1] + Math.atan2(y - frame.sinLatitude * correction,
    z + frame.cosLatitude * correction) * frame.gridScale[1];
  if (cx < 0 || cx > width - 1 || cy < 0 || cy > height - 1) return norm - radius - parent;
  const weight = smooth(Math.min(cx, width - 1 - cx) / relief[d + 19])
    * smooth(Math.min(cy, height - 1 - cy) / relief[d + 19]);
  const actor = bilinear(pointSamples, width, cx, cy);
  return norm - radius - (parent * (1 - weight) + actor * weight);
}
const summaries = [], cases = [];
for (const error of [2, 0.05]) {
  const summary = { positionErrorMetres: error, cases: 0, domainUnknown: 0, enclosures: 0,
    positive: 0, usefulPositive: 0, mixedWeight: 0, witnessChecks: 0, witnessViolations: 0,
    omittedHeightsControlViolations: 0, parentNodes: 0, pointNodes: 0 };
  for (let r = 0; r < trace.trace.indices.length; r++) {
    const index = trace.trace.indices[r], base = r * 4100 * 4;
    if (index < 0 || index >= rays.length / 8 || recorded[base + 12] !== 5
      || trace.words.slice(r * 4, r * 4 + 4).some((v, i) => v !== rows.words[index * 4 + i])) throw Error('Actual trace identity/terminal drift');
    const origin = bodyPosition(Array.from(rays.slice(index * 8, index * 8 + 3)));
    const direction = Array.from(rays.slice(index * 8 + 4, index * 8 + 7));
    const times = Array.from({ length: 1024 }, (_, step) => recorded[base + 16 + step * 16 + 1]);
    for (const step of [...Array.from({ length: 16 }, (_, i) => i * 64), 1023]) for (const reach of [16, 64, 256]) {
      summary.cases++;
      const lo = times[step], hi = Math.min(lo + reach, recorded[base + 1]);
      const start = plus(origin, direction, lo), end = plus(origin, direction, hi);
      const parent = boundParentSegment({ start, end, radius, west: -180 + relief[11] * 5,
        north: 90 - relief[12] * 5, positionErrorMetres: error });
      const point = boundPointSegmentCoordinates({ ...frame, start, end, positionErrorMetres: error });
      if (!parent || !point || !(hi > lo)) { summary.domainUnknown++; continue; }
      summary.enclosures++;
      const p = parentQuery(parent.cells), actor = actorRange(point);
      summary.parentNodes += p.visitedNodes; summary.pointNodes += actor.nodes;
      const radial = f32Range(parent.minAltitude, parent.maxAltitude);
      const bound = boundPointField({ radialAltitude: radial, parent: boundBilinearHeightRange([p.min, p.max]),
        actor: actor.height, actorWeight: actor.weight });
      const control = boundPointField({ radialAltitude: radial, parent: [0, 0], actor: [0, 0], actorWeight: actor.weight });
      const classification = classifyPointFieldInterval(bound.field, f32Range(lo, hi));
      const positive = classification.classification === 'positive-outside-band';
      const mixed = actor.weight[0] < 1 && actor.weight[1] > 0;
      const probes = times.filter(t => t > lo && t <= hi).length;
      if (positive) summary.positive++;
      if (positive && probes > 1) summary.usefulPositive++;
      if (mixed) summary.mixedWeight++;
      for (let k = 0; k <= 16; k++) {
        const field = witness(plus(origin, direction, lo + (hi - lo) * k / 16));
        summary.witnessChecks++;
        if (!Number.isFinite(field) || field < bound.field[0] || field > bound.field[1]) summary.witnessViolations++;
        if (field < control.field[0] || field > control.field[1]) summary.omittedHeightsControlViolations++;
      }
      cases.push({ error, index, step, reach, lo, hi, field: bound.field, weight: actor.weight,
        classification: classification.classification, mixed, recordedProbesWithinSegment: probes,
        parentNodes: p.visitedNodes, pointNodes: actor.nodes });
    }
  }
  summaries.push(summary);
}
const report = { schema: 1, scope: 'Float64 short mixed-field segment admission at four recorded exhausted rays; sampled enclosure controls only, not WGSL/f32 certification, GPU traversal, saved-query total or FPS.',
  workloadSHA256: sha, captureRevision: capture.metadata.buildInfo.revision, queryMode,
  models: '2m and exploratory 0.05m positional uncertainty; neither establishes a portable GPU error bound',
  stepStride: 64, includesStep1023: true, reachesMetres: [16, 64, 256],
  sourceSHA256: Object.fromEntries(await Promise.all([
    ['analyzer', new URL(import.meta.url)], ['pointDomain', new URL('./candidates/point-segment-domain.mjs', import.meta.url)],
    ['parentDomain', new URL('./candidates/parent-segment-domain.mjs', import.meta.url)],
    ['pyramid', new URL('../engine/terrain/height-range-pyramid.mjs', import.meta.url)],
    ['query', new URL('../engine/terrain/height-range-query.mjs', import.meta.url)],
    ['fieldRange', new URL('../engine/terrain/point-field-range.mjs', import.meta.url)],
  ].map(async ([name, url]) => [name, createHash('sha256').update(await readFile(url)).digest('hex')]))), summaries, cases };
await writeFile(resolve(reportPath), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ scope: report.scope, summaries }));
if (summaries.some(s => s.witnessViolations || !s.omittedHeightsControlViolations)) process.exitCode = 1;
