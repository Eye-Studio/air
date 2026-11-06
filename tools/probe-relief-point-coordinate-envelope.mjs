import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prepareCapturedHeightHierarchies } from './captured-height-hierarchies.mjs';
import { boundReliefPointCoordinateF32 } from './relief-point-coordinate-envelope.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, text) => { if (!ok) throw Error(text); };
const pins = {
  'relief-position-envelope-20261107/report.json.gz': '22e972d95deae29029c09dc852622bee9c9e48d8159cf8d3ed227d7b2d4c20fa',
  'relief-texture-20261106/textureProbe.bin.gz': '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b',
};
export function probeCapturedPointCoordinateEnvelopes() {
  const load = (name, max) => {
    const bytes = gunzipSync(readFileSync(new URL(`../docs/evidence/${name}`, import.meta.url)), { maxOutputLength: max });
    check(sha(bytes) === pins[name], `Pinned input required: ${name}`); return bytes;
  };
  const positions = JSON.parse(load(Object.keys(pins)[0], 3 * 1024 * 1024));
  check(positions.boxes.length === 5334 && positions.segments.length === 1136 && positions.canRejectRay === false,
    'Complete fixed position cohort required');
  const bytes = load(Object.keys(pins)[1], 21 * 1024 * 1024);
  const logical = new Float32Array(bytes.length / 4);
  for (let i = 0; i < logical.length; i++) logical[i] = bytes.readFloatLE(i * 4);
  const snapshot = prepareCapturedHeightHierarchies(logical);
  const sources = ['actor', 'camera'].filter(role => snapshot.sources[role]).map(role => {
    const frame = snapshot.sources[role].frame;
    const frameBytes = Buffer.alloc(128); frame.forEach((v, i) => frameBytes.writeFloatLE(v, i * 4));
    const summarize = rows => {
      let supported = 0, maximumWidth = 0;
      const reasons = {};
      const bounds = rows.map(row => {
        const box = row.positionBox ?? { minimum: row.minimum, maximum: row.maximum };
        const result = boundReliefPointCoordinateF32(frame, box);
        check(result.canRejectRay === false && result.mappingCertificate === false, 'Nonproduction scope required');
        if (result.operationTreeSupported) {
          supported++; maximumWidth = Math.max(maximumWidth,
            ...['x', 'y'].map(k => result.coordinate[k][1] - result.coordinate[k][0]));
        } else reasons[result.reason] = (reasons[result.reason] ?? 0) + 1;
        return { queryIndex: row.queryIndex, index: row.index ?? null, leafIndex: row.leafIndex ?? null,
          coordinate: result.coordinate, reason: result.reason };
      });
      return { total: rows.length, supported, unresolved: rows.length - supported, maximumWidthCells: maximumWidth, reasons, bounds };
    };
    return { role, frameSha256: sha(frameBytes), points: summarize(positions.boxes), segments: summarize(positions.segments) };
  });
  return { scope: 'CPU operation-tree projection envelopes, not observed GPU coordinates or complete field clearance',
    pins, sourcePins: Object.fromEntries(['relief-f32-ops.mjs', 'relief-atan2-envelope.mjs', 'relief-point-coordinate-envelope.mjs']
      .map(name => [name, sha(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))])),
    version: snapshot.version, sources, canRejectRay: false, mappingCertificate: false, fieldCertificate: false,
    portableWgslCertificate: false, performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.argv.length === 3 && !existsSync(process.argv[2]), 'Usage: FRESH_OUTPUT.json');
  const report = probeCapturedPointCoordinateEnvelopes();
  writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report.sources.map(({ role, points, segments }) => ({ role,
    points: { ...points, bounds: undefined }, segments: { ...segments, bounds: undefined } }))));
}
