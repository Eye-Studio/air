import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
const pins = Object.freeze({
  queries: '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d',
  field: '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b',
  roots: '0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36',
  color: '02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d',
});
const extents = Object.freeze({
  'textureProbe.bin': 20635844,
  'root.bin': 45852,
  'textureRoot.bin': 45852,
  'textureRoot-changed.bin': 45852,
  'textureRoot-omitted.bin': 45852,
  'reference.bin': 1048576,
  'textureReference.bin': 1048576,
  'queries.bin': 366816,
});

/** Fixed retained-fixture consistency only: no GPU attestation or cost/quality admission. */
export function verifyReliefTextureReadback(report, buffers) {
  check(report?.ok === true && Array.isArray(report.errors) && report.errors.length === 0,
    'Successful relief texture diagnostic required');
  check(report.performanceAccepted === false && report.fullSceneAccepted === false,
    'Performance/full-scene acceptance must remain false');
  for (const [name, value] of Object.entries(report)) {
    if (name.endsWith('Accepted')) check(value === false, `Unsupported acceptance claim: ${name}`);
  }
  check(report.fieldBytes === extents['textureProbe.bin'] && report.fieldSha256 === pins.field,
    'Pinned field metadata required');
  check(report.queries === 11463 && report.positiveRoots === 5719
    && report.rootSha256 === pins.roots && report.colorSha256 === pins.color, 'Pinned root/color metadata required');
  const texture = report.texture;
  check(texture?.format === 'r32uint' && texture.width === 1024 && texture.height === 5039
    && texture.count === 5158961 && texture.count * 4 === report.fieldBytes
    && texture.height === Math.ceil(texture.count / texture.width), 'Exact texture dimensions/logical count required');
  const names = Object.keys(extents);
  check(Array.isArray(report.artifacts) && report.artifacts.length === names.length
    && report.artifacts.every(a => a && names.includes(a.name))
    && new Set(report.artifacts.map(a => a.name)).size === names.length, 'Exact eight artifact entries required');
  check(buffers && Object.keys(buffers).length === names.length && Object.keys(buffers).every(name => names.includes(name)),
    'Exact eight artifact buffers required');
  const hashes = {};
  for (const [name, size] of Object.entries(extents)) {
    const artifact = report.artifacts.find(a => a.name === name), bytes = buffers[name];
    check(Buffer.isBuffer(bytes) && bytes.length === size && artifact.bytes === size, `Artifact extent: ${name}`);
    hashes[name] = sha(bytes);
    check(artifact.sha256 === hashes[name], `Artifact hash: ${name}`);
  }
  check(hashes['queries.bin'] === pins.queries, 'Pinned complete query bytes changed');
  check(hashes['textureProbe.bin'] === pins.field, 'Pinned complete field roundtrip changed');
  check(buffers['root.bin'].equals(buffers['textureRoot.bin']), 'Full root bit identity failed');
  check(buffers['reference.bin'].equals(buffers['textureReference.bin']), 'Full sky color bit identity failed');
  let positiveRoots = 0;
  for (let at = 0; at < extents['root.bin']; at += 4) {
    const root = buffers['root.bin'].readFloatLE(at);
    check(Number.isFinite(root), 'Nonfinite retained root');
    if (root > 0) positiveRoots++;
    // Require the exact canonical miss bits, not merely < 0 (which admits -Inf).
    check(buffers['textureRoot-changed.bin'].readUInt32LE(at) === 0xbf800000, 'Changed direction must be exact -1.0 miss');
    check(buffers['textureRoot-omitted.bin'].readUInt32LE(at) === 0x7fc0a111, 'Omitted root poison changed');
  }
  check(positiveRoots === 5719, 'Positive-root coverage changed');
  check(hashes['root.bin'] === pins.roots, 'Pinned full root values changed');
  check(hashes['reference.bin'] === pins.color, 'Pinned full sky values changed');
  return {
    valid: true, artifacts: names.length, fieldBytes: extents['textureProbe.bin'], fieldWords: texture.count,
    fieldSha256: pins.field, queries: extents['queries.bin'] / 32, positiveRoots,
    rootSha256: pins.roots, colorSha256: pins.color,
    texture: { format: 'r32uint', width: 1024, height: 5039, count: 5158961 },
    sourceAccepted: false, ordinarySceneAccepted: false, qualityAccepted: false,
    performanceAccepted: false, fullSceneAccepted: false,
    evidence: 'Offline pinned field/root/sky bytes and two controls only; not runtime attestation, general geometry/quality, OOB transport, cost, native or Metal acceptance.',
  };
}
