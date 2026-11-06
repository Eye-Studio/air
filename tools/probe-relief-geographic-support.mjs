import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prepareCapturedHeightHierarchies } from './captured-height-hierarchies.mjs';
import { boundReliefGeographyF32 } from './relief-geography-envelope.mjs';
import { boundReliefParentSampleF32 } from './relief-parent-sample-envelope.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
export function probeCapturedGeographicSupport() {
  const pins = {
    'relief-position-envelope-20261107/report.json.gz': '22e972d95deae29029c09dc852622bee9c9e48d8159cf8d3ed227d7b2d4c20fa',
    'relief-texture-20261106/textureProbe.bin.gz': '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b',
    'relief-query-counters-20261106/scene-uniform.bin.gz': '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53',
  };
  const load = (name, max) => {
    const bytes = gunzipSync(readFileSync(new URL('../docs/evidence/' + name, import.meta.url)), { maxOutputLength: max });
    check(sha(bytes) === pins[name], 'Pinned input required: ' + name); return bytes;
  };
  const positions = JSON.parse(load(Object.keys(pins)[0], 3 * 1024 * 1024));
  const bytes = load(Object.keys(pins)[1], 21 * 1024 * 1024), floats = new Float32Array(bytes.length / 4);
  for (let i = 0; i < floats.length; i++) floats[i] = bytes.readFloatLE(i * 4);
  const snapshot = prepareCapturedHeightHierarchies(floats);
  const uniform = load(Object.keys(pins)[2], 1024);
  const vector = i => [0, 1, 2, 3].map(k => uniform.readFloatLE(i * 16 + k * 4));
  const frame = { radius: vector(22)[1], cameraHeight: vector(14)[3], cameraPosition: vector(1).slice(0, 3), bodyCenter: vector(14).slice(0, 3) };
  const summarize = rows => {
    let supported = 0, unresolved = 0, maximumLatitudeWidth = 0, maximumLongitudeWidth = 0, maximumHeightWidth = 0;
    const reasons = {};
    const bounds = rows.map(row => {
      const box = row.positionBox ?? { minimum: row.minimum, maximum: row.maximum };
      const geography = boundReliefGeographyF32(frame, box);
      const parent = geography.operationTreeSupported ? boundReliefParentSampleF32(snapshot, geography) : null;
      const reason = geography.reason ?? parent?.reason ?? null;
      if (!reason) {
        supported++;
        maximumLatitudeWidth = Math.max(maximumLatitudeWidth, geography.latitude[1] - geography.latitude[0]);
        maximumLongitudeWidth = Math.max(maximumLongitudeWidth, geography.longitude[1] - geography.longitude[0]);
        maximumHeightWidth = Math.max(maximumHeightWidth, parent.height[1] - parent.height[0]);
      } else { unresolved++; reasons[reason] = (reasons[reason] ?? 0) + 1; }
      return { queryIndex: row.queryIndex, index: row.index ?? null, leafIndex: row.leafIndex ?? null, geography, parent, reason };
    });
    return { total: rows.length, supported, unresolved, maximumLatitudeWidth, maximumLongitudeWidth, maximumHeightWidth, reasons, bounds };
  };
  return { scope: 'Rounded geographic/parent operation-tree support only; not complete radial/field clearance or performance',
    pins, frame, version: snapshot.version, logicalSha256: snapshot.logicalSha256,
    sourcePins: Object.fromEntries(['relief-geographic-ops.mjs', 'relief-geography-envelope.mjs', 'relief-parent-sample-envelope.mjs'].map(name =>
      [name, sha(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))])),
    points: summarize(positions.boxes), segments: summarize(positions.segments),
    canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.argv.length === 3 && !existsSync(process.argv[2]), 'Usage: FRESH_OUTPUT.json');
  const report = probeCapturedGeographicSupport();
  writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(Object.fromEntries(['points', 'segments'].map(k => [k, { ...report[k], bounds: undefined }]))));
}
