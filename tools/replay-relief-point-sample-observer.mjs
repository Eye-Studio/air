import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prepareCapturedHeightHierarchies } from './captured-height-hierarchies.mjs';
import { analyzePointSampleReadback } from './relief-point-sample-observer.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
const pins = {
  'normal.bin': 'bfac9e15c7a1c38b5d059b30ea67017e6b3bd55e7c811ea4e4dc9f9e21c3eed3',
  'changed.bin': '98bc0d262fd9ebbb54cc039f579f71b5e3e275cadc432d35855f75a084ff0e83',
};
export function replayPointSampleObserver() {
  const load = (path, max = 1024 * 1024) => gunzipSync(readFileSync(new URL('../docs/evidence/' + path, import.meta.url)), { maxOutputLength: max });
  const bytes = load('relief-texture-20261106/textureProbe.bin.gz', 21 * 1024 * 1024);
  check(sha(bytes) === '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b', 'Pinned complete field required');
  const floats = new Float32Array(bytes.length / 4);
  for (let i = 0; i < floats.length; i++) floats[i] = bytes.readFloatLE(i * 4);
  const source = prepareCapturedHeightHierarchies(floats).sources.actor;
  const results = {};
  const oldPins = { 'normal.bin': '28cbf7fd0c6bfb88ed1195c7252501d428cdccdda56c4b5548c5a98f57c63109',
    'changed.bin': '7681999dd7a4e55870999ef60ead242022e6ba45df763d2aac1123fe2e45285b' };
  for (const [name, pin] of Object.entries(pins)) {
    const observed = load('relief-point-sample-envelope-20261107/' + name + '.gz');
    const old = load('relief-point-coordinate-observer-20261107/' + name + '.gz');
    check(sha(observed) === pin && sha(old) === oldPins[name], 'Pinned readback required');
    let changedPrefixRecords = 0;
    for (let i = 0; i < 5334; i++) {
      if (!observed.subarray(i * 48, i * 48 + 32).equals(old.subarray(i * 32, i * 32 + 32))) changedPrefixRecords++;
    }
    const analysis = analyzePointSampleReadback(5334, observed, source);
    check(analysis.heightEscapes === 0 && analysis.weightEscapes === 0, 'Retained sample escaped refined envelope');
    results[name] = { analysis, changedPrefixRecords };
  }
  return { scope: 'CPU reanalysis of unchanged actual GPU bytes using refined single-cell posting bounds, not a new GPU execution',
    pins, sourcePins: Object.fromEntries(['relief-f32-blend.mjs', 'relief-point-sample-envelope.mjs', 'relief-point-sample-observer.mjs']
      .map(name => [name, sha(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))])),
    results, canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.argv.length === 3 && !existsSync(process.argv[2]), 'Usage: FRESH_OUTPUT.json');
  const report = replayPointSampleObserver();
  writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report.results));
}
