import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
const pins = Object.freeze({
  field: '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b',
  queries: '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d',
  roots: '0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36',
  color: '02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d',
});
const extents = Object.freeze({ 'root.bin': 45852, 'contextRoot.bin': 45852,
  'contextRoot-changed.bin': 45852, 'contextRoot-omitted.bin': 45852,
  'reference.bin': 1048576, 'contextReference.bin': 1048576, 'queries.bin': 366816 });

/** Pinned retained consistency, not execution attestation or cost acceptance. */
export function verifyReliefRootContextReadback(report, buffers) {
  check(report?.ok === true && Array.isArray(report.errors) && report.errors.length === 0, 'Successful diagnostic required');
  check(report.rootLocalContext === true && report.performanceAccepted === false && report.fullSceneAccepted === false,
    'QA-only root-local diagnostic required');
  for (const [key, value] of Object.entries(report)) {
    if (key.endsWith('Accepted')) check(value === false, 'Unsupported acceptance claim');
  }
  check(report.fieldBytes === 20635844 && report.fieldSha256 === pins.field, 'Pinned field metadata required');
  check(report.queries === 11463 && report.positiveRoots === 5719 && report.rootSha256 === pins.roots
    && report.colorSha256 === pins.color, 'Pinned result metadata required');
  const names = Object.keys(extents);
  check(Array.isArray(report.artifacts) && report.artifacts.length === names.length
    && report.artifacts.every(a => a && names.includes(a.name))
    && new Set(report.artifacts.map(a => a.name)).size === names.length, 'Exact seven artifact entries required');
  check(buffers && Object.keys(buffers).length === names.length && Object.keys(buffers).every(n => names.includes(n)),
    'Exact seven buffers required');
  for (const [name, bytes] of Object.entries(extents)) {
    const actual = buffers[name], entry = report.artifacts.find(a => a.name === name);
    check(Buffer.isBuffer(actual) && actual.length === bytes && entry.bytes === bytes, `Artifact extent: ${name}`);
    check(sha(actual) === entry.sha256, `Artifact hash: ${name}`);
  }
  check(sha(buffers['queries.bin']) === pins.queries, 'Pinned queries changed');
  check(buffers['root.bin'].equals(buffers['contextRoot.bin']), 'Root identity failed');
  check(sha(buffers['root.bin']) === pins.roots, 'Pinned roots changed');
  check(buffers['reference.bin'].equals(buffers['contextReference.bin']), 'Sky identity failed');
  check(sha(buffers['reference.bin']) === pins.color, 'Pinned sky changed');
  let positives = 0;
  for (let at = 0; at < extents['root.bin']; at += 4) {
    const root = buffers['root.bin'].readFloatLE(at);
    check(Number.isFinite(root), 'Nonfinite root');
    if (root > 0) positives++;
    check(buffers['contextRoot-changed.bin'].readUInt32LE(at) === 0xbf800000, 'Direction control requires exact -1');
    check(buffers['contextRoot-omitted.bin'].readUInt32LE(at) === 0x7fc0a111, 'Omission poison changed');
  }
  check(positives === 5719, 'Positive root coverage changed');
  return { valid: true, artifacts: names.length, queries: 11463, positiveRoots: positives,
    sourceAccepted: false, performanceAccepted: false, fullSceneAccepted: false,
    scope: 'Retained binary consistency only; not ordinary image, FPS or platform acceptance' };
}
