import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prepareCapturedHeightHierarchies } from './captured-height-hierarchies.mjs';
import { boundReliefPointSampleF32 } from './relief-point-sample-envelope.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
export function probeCapturedPointSampleEnvelopes() {
  const pins = {
    'relief-point-coordinate-envelope-20261107/report.json.gz': '31196b0d6e5b32927337dbd47a6f3b897b53355135b108d10f34cb71b54fb470',
    'relief-texture-20261106/textureProbe.bin.gz': '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b',
  };
  const load = (path, max) => {
    const raw = gunzipSync(readFileSync(new URL('../docs/evidence/' + path, import.meta.url)), { maxOutputLength: max });
    check(sha(raw) === pins[path], 'Pinned source required: ' + path); return raw;
  };
  const coordinates = JSON.parse(load(Object.keys(pins)[0], 3 * 1024 * 1024));
  const bytes = load(Object.keys(pins)[1], 21 * 1024 * 1024), floats = new Float32Array(bytes.length / 4);
  for (let i = 0; i < floats.length; i++) floats[i] = bytes.readFloatLE(i * 4);
  const snapshot = prepareCapturedHeightHierarchies(floats), source = snapshot.sources.actor;
  const groups = Object.fromEntries(['points', 'segments'].map(name => {
    const rows = coordinates.sources[0][name].bounds;
    let supported = 0, unresolved = 0, outsideOnly = 0, maximumHeightWidth = 0, maximumWeightWidth = 0;
    let visitedNodes = 0, sampleReads = 0, globalBudgetFallbacks = 0;
    const bounds = rows.map(row => {
      if (!row.coordinate) { unresolved++; return { queryIndex: row.queryIndex, index: row.index, leafIndex: row.leafIndex,
        height: null, weight: null, reason: row.reason }; }
      const result = boundReliefPointSampleF32(source, row.coordinate);
      if (result.operationTreeSupported) {
        supported++; outsideOnly += Number(result.outsideOnly);
        maximumHeightWidth = Math.max(maximumHeightWidth, result.height[1] - result.height[0]);
        maximumWeightWidth = Math.max(maximumWeightWidth, result.weight[1] - result.weight[0]);
      } else unresolved++;
      if (result.sourceRange) {
        visitedNodes += result.sourceRange.visitedNodes; sampleReads += result.sourceRange.sampleReads;
        globalBudgetFallbacks += Number(result.sourceRange.scope === 'global-budget-fallback');
      }
      return { queryIndex: row.queryIndex, index: row.index, leafIndex: row.leafIndex, ...result };
    });
    return [name, { total: rows.length, supported, unresolved, outsideOnly, maximumHeightWidth, maximumWeightWidth,
      visitedNodes, sampleReads, globalBudgetFallbacks, bounds }];
  }));
  return { scope: 'CPU rounded actor point sampling over prior projected boxes only; not complete field clearance or GPU cost',
    pins, version: snapshot.version, logicalSha256: snapshot.logicalSha256,
    sourcePins: Object.fromEntries(['relief-f32-blend.mjs', 'relief-point-sample-envelope.mjs'].map(name =>
      [name, sha(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))])),
    ...groups, canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.argv.length === 3 && !existsSync(process.argv[2]), 'Usage: FRESH_OUTPUT.json');
  const report = probeCapturedPointSampleEnvelopes();
  writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(Object.fromEntries(['points', 'segments'].map(k => [k, { ...report[k], bounds: undefined }]))));
}
