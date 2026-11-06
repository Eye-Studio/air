import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
const pins = Object.freeze({
  field: '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b',
  queries: '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d',
  roots: '0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36',
  color: '02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d',
});
const extents = Object.freeze({
  'frameProbe.bin': 128, 'frameProbe-changed.bin': 128, 'frameProbe-fallback.bin': 128,
  'framePacket.bin': 144, 'root.bin': 45852, 'frameRoot.bin': 45852,
  'frameRoot-changed.bin': 45852, 'frameRoot-omitted.bin': 45852,
  'reference.bin': 1048576, 'frameReference.bin': 1048576, 'queries.bin': 366816,
});

/** Fixed retained-fixture consistency only; fieldBytes is the prior pinned raw field. */
export function verifyReliefFrameUniformReadback(report, buffers, fieldBytes) {
  check(Buffer.isBuffer(fieldBytes) && fieldBytes.length === 20635844 && sha(fieldBytes) === pins.field,
    'Pinned prior field bytes required');
  check(report?.ok === true && Array.isArray(report.errors) && report.errors.length === 0,
    'Successful frame-uniform diagnostic required');
  check(report.performanceAccepted === false && report.fullSceneAccepted === false,
    'Performance/full-scene acceptance must remain false');
  for (const [name, value] of Object.entries(report)) {
    if (name.endsWith('Accepted')) check(value === false, `Unsupported acceptance claim: ${name}`);
  }
  check(report.fieldBytes === fieldBytes.length && report.fieldSha256 === pins.field, 'Pinned field metadata required');
  check(report.queries === 11463 && report.positiveRoots === 5719
    && report.rootSha256 === pins.roots && report.colorSha256 === pins.color, 'Pinned root/color metadata required');
  const names = Object.keys(extents);
  check(Array.isArray(report.artifacts) && report.artifacts.length === names.length
    && report.artifacts.every(a => a && names.includes(a.name))
    && new Set(report.artifacts.map(a => a.name)).size === names.length, 'Exact eleven artifact entries required');
  check(buffers && Object.keys(buffers).length === names.length && Object.keys(buffers).every(name => names.includes(name)),
    'Exact eleven artifact buffers required');
  const hashes = {};
  for (const [name, size] of Object.entries(extents)) {
    const artifact = report.artifacts.find(a => a.name === name), bytes = buffers[name];
    check(Buffer.isBuffer(bytes) && bytes.length === size && artifact.bytes === size, `Artifact extent: ${name}`);
    hashes[name] = sha(bytes);
    check(artifact.sha256 === hashes[name], `Artifact hash: ${name}`);
  }
  const packet = buffers['framePacket.bin'], descriptor = packet.readUInt32LE(0);
  check(report.frameUniform?.bytes === 144 && report.frameUniform.descriptor === 2695220
    && report.frameUniform.sha256 === hashes['framePacket.bin'], 'Exact frame packet metadata required');
  check(descriptor === 2695220 && fieldBytes.readFloatLE(15 * 4) === descriptor
    && descriptor + 40 <= fieldBytes.length / 4, 'Packet actor descriptor mismatch');
  check(packet.subarray(4, 16).every(byte => byte === 0), 'Packet padding must be zero');
  const rawFrame = fieldBytes.subarray((descriptor + 4) * 4, (descriptor + 36) * 4);
  check(packet.subarray(16).equals(rawFrame), 'Packet frame differs from pinned raw field');
  const normal = buffers['frameProbe.bin'], changed = buffers['frameProbe-changed.bin'];
  check(normal.equals(rawFrame), 'Normal frame probe differs from raw packet frame');
  check(changed.readUInt32LE(0) === ((normal.readUInt32LE(0) ^ 1) >>> 0)
    && changed.subarray(4).equals(normal.subarray(4)) && !changed.equals(normal), 'Changed uniform probe must flip only first word bit zero');
  check(buffers['frameProbe-fallback.bin'].equals(normal), 'Descriptor-mismatch fallback probe differs');
  check(hashes['queries.bin'] === pins.queries, 'Pinned complete query bytes changed');
  check(buffers['root.bin'].equals(buffers['frameRoot.bin']), 'Full root bit identity failed');
  check(buffers['reference.bin'].equals(buffers['frameReference.bin']), 'Full sky color bit identity failed');
  let positiveRoots = 0;
  for (let at = 0; at < extents['root.bin']; at += 4) {
    const root = buffers['root.bin'].readFloatLE(at);
    check(Number.isFinite(root), 'Nonfinite retained root');
    if (root > 0) positiveRoots++;
    check(buffers['frameRoot-changed.bin'].readUInt32LE(at) === 0xbf800000, 'Changed direction must be exact -1.0 miss');
    check(buffers['frameRoot-omitted.bin'].readUInt32LE(at) === 0x7fc0a111, 'Omitted root poison changed');
  }
  check(positiveRoots === 5719, 'Positive-root coverage changed');
  check(hashes['root.bin'] === pins.roots, 'Pinned full root values changed');
  check(hashes['reference.bin'] === pins.color, 'Pinned full sky values changed');
  return {
    valid: true, artifacts: names.length, fieldBytes: fieldBytes.length, fieldSha256: pins.field,
    frameUniform: { bytes: 144, descriptor, sha256: hashes['framePacket.bin'] }, frameWords: 32,
    queries: 11463, positiveRoots, rootSha256: pins.roots, colorSha256: pins.color,
    sourceAccepted: false, ordinarySceneAccepted: false, qualityAccepted: false,
    performanceAccepted: false, fullSceneAccepted: false,
    evidence: 'Offline pinned actor packet/probe/root/sky bytes only; not runtime attestation, root sensitivity to changed frames, general quality, cost, native or Metal acceptance.',
  };
}
