import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createSphericalPrefixDiagnostic } from '../engine/terrain/spherical-prefix-diagnostic.mjs';
import { createPointRootQualifier } from '../engine/terrain/point-root-qualification.mjs';

const PIN = 'e5cad61f1004bc78052405d35316d7f8c435c53460d0775205e79b3d53c49820';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const RAD = Math.PI / 180;

/** Fixed authenticated frame75 analysis, not a general workload codec. The
 * whole-file pin precedes every offset read; no external worktree dependency.
 */
export function inspectCapturedSphericalPrefix(bytes, { collectQueries = false } = {}) {
  if (!(bytes instanceof Uint8Array) || hash(bytes) !== PIN) throw Error('Authenticated frame75 capture required');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const envelope = JSON.parse(new TextDecoder().decode(bytes.subarray(112, 112 + view.getUint32(104, true))));
  const section = name => {
    const item = envelope.sections.find(s => s.name === name);
    const data = bytes.slice(96 + item.offset, 96 + item.offset + item.length);
    if (hash(data) !== item.sha256) throw Error('Section integrity: ' + name);
    return data;
  };
  const sections = Object.fromEntries(['relief', 'uniforms', 'scratch', 'solar'].map(name => [name, section(name)]));
  const floats = data => new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  const relief = floats(sections.relief), uniforms = floats(sections.uniforms);
  const descriptor = relief[15], d = relief.subarray(descriptor, descriptor + 40);
  if (relief[0] !== 3 || d[11] !== 513 || d[15] !== 513 || d[19] !== 32 || d[33] !== 3855) {
    throw Error('Pinned point descriptor schema');
  }
  const lon = Math.atan2(-d[10], d[8]), lat = Math.atan2(d[24], d[25]);
  const grid = { horizontalCrs: 4326, verticalCrs: 3855, grid: 'PixelIsPoint', width: d[11], height: d[15],
    origin: [(lon - d[20] / d[22]) / RAD, (lat - d[21] / d[23]) / RAD],
    step: [1 / d[22] / RAD, 1 / d[23] / RAD], samples: relief.slice(d[2], d[2] + d[11] * d[15]) };
  const diagnostic = createSphericalPrefixDiagnostic({ grid, rectangle: { x0: 33, y0: 33, x1: 479, y1: 479 },
    radius: uniforms[89], generation: PIN });
  const up = [uniforms[4] - uniforms[56], uniforms[5] - uniforms[57], uniforms[6] - uniforms[58]];
  const upLength = Math.hypot(...up);
  const stored = createPointRootQualifier({ frame: d.slice(4, 36), samples: grid.samples,
    radius: uniforms[89], camera: { position: { x: uniforms[4], y: uniforms[5], z: uniforms[6] },
      up: { x: Math.fround(up[0] / upLength), y: Math.fround(up[1] / upLength), z: Math.fround(up[2] / upLength) },
      height: uniforms[59] }, version: relief[0] });
  const layouts = envelope.metadata.manifest.layouts;
  const member = (type, name) => layouts[type].members.find(m => m.name === name).offset;
  const stride = layouts.SpecularCompactPixel.stride;
  const leaf = member('SpecularCompactPixel', 'leaf'), hit = leaf + member('SpecularContinuationLeaf', 'hit');
  const scratch = new DataView(sections.scratch.buffer);
  const get = (i, offset) => scratch.getFloat32(i * stride + offset, true);
  const vector = (i, offset) => ({ x: get(i, offset), y: get(i, offset + 4), z: get(i, offset + 8) });
  const reasons = {}, qualified = [], fields = { min: Infinity, max: -Infinity };
  const storedReasons = {}, storedMetrics = { count: 0, maximumAbsoluteDistanceDeltaMeters: 0,
    minimumDistanceDeltaMeters: Infinity, maximumDistanceDeltaMeters: -Infinity, maximumCells: 0 };
  let gravityLeaves = 0;
  const queries = [], witnesses = [];
  for (let i = 0; i < sections.scratch.length / stride; i++) {
    const t = get(i, hit + member('Hit', 't'));
    if (!(get(i, member('SpecularCompactPixel', 'isSpecular')) > .5)
        || get(i, member('SpecularCompactPixel', 'usePassThrough')) > .5
        || !(get(i, member('SpecularCompactPixel', 'base') + member('SpecularStageBase', 'applyReflection')) > .5)
        || !(get(i, leaf + member('SpecularContinuationLeaf', 'useShaded')) > .5)
        || !(get(i, hit + member('Hit', 'isGravityBody')) > .5)
        || get(i, hit + member('Hit', 'emission')) > .001 || !(t >= 0)) continue;
    gravityLeaves++;
    const sceneOrigin = vector(i, leaf + member('SpecularContinuationLeaf', 'ro'));
    const origin = { ...sceneOrigin };
    origin.x -= uniforms[56]; origin.y -= uniforms[57]; origin.z -= uniforms[58];
    const direction = vector(i, leaf + member('SpecularContinuationLeaf', 'rd'));
    const storedResult = stored.inspect({ origin: sceneOrigin, direction, tRange: [.01, t + 4],
      bracket: [Math.max(.01, t - 4), t + 4] });
    if (collectQueries) {
      // Reinspect the actual f32 bracket submitted by the GPU fixture.
      const a = Math.fround(Math.max(.01, t - 4)), b = Math.fround(t + 4);
      const inspection = stored.inspect({ origin: sceneOrigin, direction, tRange: [Math.fround(.01), b], bracket: [a, b] });
      queries.push(sceneOrigin.x, sceneOrigin.y, sceneOrigin.z, 0, direction.x, direction.y, direction.z, 0, t, a, b, b);
      witnesses.push({ index: i, seed: t, origin: sceneOrigin, direction, bracket: [a, b],
        status: inspection.status, reason: inspection.reason || null,
        refinedDistance: inspection.distance ?? null, cells: inspection.cells ?? null });
    }
    const reason = storedResult.reason || storedResult.status;
    storedReasons[reason] = (storedReasons[reason] || 0) + 1;
    if (storedResult.status === 'continuous-model-candidate') {
      const delta = storedResult.distance - t;
      storedMetrics.count++;
      storedMetrics.maximumAbsoluteDistanceDeltaMeters = Math.max(storedMetrics.maximumAbsoluteDistanceDeltaMeters, Math.abs(delta));
      storedMetrics.minimumDistanceDeltaMeters = Math.min(storedMetrics.minimumDistanceDeltaMeters, delta);
      storedMetrics.maximumDistanceDeltaMeters = Math.max(storedMetrics.maximumDistanceDeltaMeters, delta);
      storedMetrics.maximumCells = Math.max(storedMetrics.maximumCells, storedResult.cells);
    }
    // Fixed prospective bracket policy, NOT the captured solver's bracket.
    const result = diagnostic.assess({ origin, direction, tMin: .01, tMax: t + 4, positionErrorMeters: .1 });
    reasons[result.reason] = (reasons[result.reason] || 0) + 1;
    if (result.idealQualified) {
      qualified.push({ index: i, rootDistanceBoundMeters: result.rootDistanceBoundMeters });
      fields.min = Math.min(fields.min, result.decreasingMarginPerMeter);
      fields.max = Math.max(fields.max, result.rootDistanceBoundMeters);
    }
  }
  const report = { schema: 1, captureSha256: PIN, frameSerial: envelope.metadata.frameSerial,
    sectionSha256: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, hash(v)])),
    scope: 'Authentic captured Expand ray origins/directions and hit distances; reconstructed ideal source from stored f32 frame, NOT actual GPU field mapping, composed geometry, nearest-hit equivalence or speed acceptance',
    runtimeAdmission: false, prospectivePolicy: { tMin: .01, tMax: 'captured hit.t + 4', positionErrorMeters: .1 },
    gravityLeaves, reasons, idealQualified: qualified.length,
    minimumDecreasingMargin: qualified.length ? fields.min : null,
    maximumConditionalRootDistanceBoundMeters: qualified.length ? fields.max : null,
    conditionalRootBoundCounts: Object.fromEntries([.02, .1, .5, 1].map(limit => [String(limit),
      qualified.filter(item => item.rootDistanceBoundMeters <= limit).length])),
    bounds: diagnostic.bounds,
    storedFrame: { reasons: storedReasons, ...storedMetrics,
      limitation: 'Continuous stored-coefficient model, not GPU f32; captured hit may belong to local triangles, NOT the global field. Delta is descriptive, not an equivalence gate.' },
    nextGate: 'Prove stored-frame/composed-field correspondence, uncovered-prefix exclusion and GPU canonical-return compatibility before geometry acceleration; fallback for every unqualified ray.' };
  return { report, queries: new Float32Array(queries), witnesses, sections, manifest: envelope.metadata.manifest };
}

export const diagnoseCapturedSphericalPrefix = bytes => inspectCapturedSphericalPrefix(bytes).report;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 3) throw Error('Usage: node tools/diagnose-captured-spherical-prefix.mjs <frame75.airatm.gz>');
  const bytes = new Uint8Array(gunzipSync(await readFile(process.argv[2]), { maxOutputLength: 128 * 1024 * 1024 }));
  console.log(JSON.stringify(diagnoseCapturedSphericalPrefix(bytes), null, 2));
}
