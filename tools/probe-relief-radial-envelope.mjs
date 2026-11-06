import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { boundReliefRadialF32 } from './relief-radial-envelope.mjs';
import { f32Mix } from './relief-f32-blend.mjs';
import { f32Sub } from './relief-f32-ops.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
export function probeCapturedRadialEnvelopes() {
  const load = (name, pin, max) => {
    const bytes = gunzipSync(readFileSync(new URL('../docs/evidence/' + name, import.meta.url)), { maxOutputLength: max });
    check(sha(bytes) === pin, 'Pinned input required: ' + name); return bytes;
  };
  const cases = JSON.parse(load('relief-geographic-observer-20261107/cases.json.gz',
    'b8803d45d312cc6d705d7179aa8380132712b40cb12ca711d1ddcbb42c2c10ae', 2 * 1024 * 1024));
  const uniform = load('relief-query-counters-20261106/scene-uniform.bin.gz',
    '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53', 1024);
  const vec = i => [0, 1, 2, 3].map(k => uniform.readFloatLE(i * 16 + k * 4));
  const frame = { radius: vec(22)[1], cameraHeight: vec(14)[3], cameraPosition: vec(1).slice(0, 3), bodyCenter: vec(14).slice(0, 3) };
  const groups = {};
  for (const [name, pin] of [['normal', 'da2d1aa7a14306b86ff20dc590812988481dca22246082092d7e80f81a30a957'],
    ['changed', '15eddb6dded6ba9e0e78e7ff67dec2798070637f40ad5396f78027d4e8ed328d']]) {
    const bytes = load('relief-geographic-observer-20261107/' + name + '.bin.gz', pin, 1024 * 1024);
    let supported = 0, unresolved = 0, escapes = 0, maximumWidth = 0;
    const bounds = cases.map((sample, index) => {
      const origin = sample.origin.map((v, i) => name === 'changed' && i === 1 ? Math.fround(v + 16) : v);
      const result = boundReliefRadialF32(frame, { origin, direction: sample.direction, minimumT: sample.parameter, maximumT: sample.parameter });
      const observed = bytes.readFloatLE(index * 80 + 72);
      if (result.operationTreeSupported) {
        supported++; maximumWidth = Math.max(maximumWidth, result.radial[1] - result.radial[0]);
        if (observed < result.radial[0] || observed > result.radial[1]) escapes++;
      } else unresolved++;
      return { index, queryIndex: sample.queryIndex, radial: result.radial, reason: result.reason, observed };
    });
    groups[name] = { samples: cases.length, supported, unresolved, escapes, maximumWidth, bounds };
  }
  const cohort = JSON.parse(load('relief-segment-cover-20261106/cohort.json.gz',
    'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d', 1024 * 1024));
  const actor = JSON.parse(load('relief-point-sample-envelope-20261107/cpu-report.json.gz',
    'd5397659f4cac8492d56520e9c0e22f7ba0a9ff816582ed6c4282dea886b12be', 8 * 1024 * 1024));
  const parent = JSON.parse(load('relief-geographic-support-20261107/report.json.gz',
    'b7012ddba54b6737b1aa439d5539bc59dcbff6f4a97fc862f798447798432197', 20 * 1024 * 1024));
  const normalBytes = load('relief-geographic-observer-20261107/normal.bin.gz',
    'da2d1aa7a14306b86ff20dc590812988481dca22246082092d7e80f81a30a957', 1024 * 1024);
  groups.normal.fieldSupported = 0; groups.normal.fieldUnresolved = 0; groups.normal.fieldEscapes = 0;
  groups.normal.maximumFieldWidth = 0;
  groups.normal.bounds.forEach((row, i) => {
    const a = actor.points.bounds[i], p = parent.points.bounds[i];
    check(a.index === i && p.index === i && a.queryIndex === row.queryIndex && p.queryIndex === row.queryIndex,
      'Complete original point-source rows required');
    row.fieldObserved = normalBytes.readFloatLE(i * 80 + 12);
    row.field = row.radial && a.height && p.parent?.height ? f32Sub(row.radial, f32Mix(p.parent.height, a.height, a.weight)) : null;
    if (row.field) {
      groups.normal.fieldSupported++; groups.normal.maximumFieldWidth = Math.max(groups.normal.maximumFieldWidth, row.field[1] - row.field[0]);
      groups.normal.fieldEscapes += Number(row.fieldObserved < row.field[0] || row.fieldObserved > row.field[1]);
    } else groups.normal.fieldUnresolved++;
  });
  let index = 0, supported = 0, unresolved = 0, positive = 0;
  const rays = cohort.results.map(row => {
    const bounds = row.cover.leaves.map((leaf, leafIndex) => {
      const a = actor.segments.bounds[index], p = parent.segments.bounds[index++];
      check(a.queryIndex === row.index && a.leafIndex === leafIndex && p.queryIndex === row.index && p.leafIndex === leafIndex, 'Complete ordered source rows required');
      const radial = boundReliefRadialF32(frame, { ...row.ray, minimumT: leaf.interval[0], maximumT: leaf.interval[1] });
      let field = null;
      if (radial.radial && a.height && p.parent?.height) {
        field = f32Sub(radial.radial, f32Mix(p.parent.height, a.height, a.weight)); supported++;
      } else unresolved++;
      const threshold = Math.max(.05, Math.abs(leaf.interval[1]) * 1e-6);
      const positiveInModel = field !== null && field[0] > threshold;
      positive += Number(positiveInModel);
      return { leafIndex, interval: leaf.interval, radial: radial.radial, radialReason: radial.reason,
        field, threshold, positiveInModel, canRejectRay: false };
    });
    return { queryIndex: row.index, expectedRoot: row.expectedRoot, positiveLeaves: bounds.filter(x => x.positiveInModel).length,
      wholeRayPositiveInModel: bounds.every(x => x.positiveInModel), bounds };
  });
  return { scope: 'CPU radial and v3 field operation-tree model only; not new GPU execution, arbitrary reassociation or rejection/cost acceptance',
    frame, normal: groups.normal, changed: groups.changed,
    segments: { total: index, supported, unresolved, positiveInModel: positive, rays },
    sourcePins: Object.fromEntries(['relief-rounding-budget.mjs', 'relief-radial-envelope.mjs'].map(name =>
      [name, sha(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))])),
    canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.argv.length === 3 && !existsSync(process.argv[2]), 'Usage: FRESH_OUTPUT.json');
  const report = probeCapturedRadialEnvelopes();
  writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ normal: { ...report.normal, bounds: undefined }, changed: { ...report.changed, bounds: undefined },
    segments: { ...report.segments, rays: report.segments.rays.map(r => ({ ...r, bounds: undefined })) } }));
}
