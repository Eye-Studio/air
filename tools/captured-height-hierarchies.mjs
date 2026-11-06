// QA preparation of immutable source indexes, not a renderer publication owner.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assertPointPairReliefPacket } from '../engine/terrain/relief-source-capability.mjs';
import { createHeightGridHierarchy } from './height-grid-hierarchy.mjs';
import { composeHeightInterval } from './composed-height-interval.mjs';

const ownedSnapshots = new WeakSet();
export function assertOwnedHeightSnapshot(snapshot) {
  if (!ownedSnapshots.has(snapshot)) throw Error('Owned captured height snapshot required');
  return snapshot;
}

export function prepareCapturedHeightHierarchies(input, { blockSize = 8 } = {}) {
  if (!(input instanceof Float32Array) || typeof SharedArrayBuffer !== 'undefined' && input.buffer instanceof SharedArrayBuffer) throw Error('Owned captured float packet required');
  const p = input.slice(), integer = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const d = p[15];
  if (![3, 4].includes(p[0]) || !integer(d, 16, p.length - 40)) throw Error('Captured point packet descriptor');
  const last = p[0] === 4 ? p[d + 37] : d;
  if (!integer(last, d, p.length - 40) || !integer(p[last + 11], 3, 1025) || !integer(p[last + 15], 3, 1025)) throw Error('Captured final point descriptor');
  const logicalLength = last + 40 + p[last + 11] * p[last + 15];
  if (logicalLength > p.length) throw Error('Captured point payload truncated');
  const logical = p.slice(0, logicalLength), shape = assertPointPairReliefPacket(logical);
  const sources = {};
  const add = (name, start, width, height, metadata, options = {}) => {
    sources[name] = Object.freeze({ name, start, width, height, ...metadata,
      hierarchy: createHeightGridHierarchy(logical.subarray(start, start + width * height), { width, height, blockSize, ...options }) });
  };
  add('coarse', 16, shape.width, shape.height, {}, { periodicX: true, poles: [logical[7], logical[8]] });
  if (shape.hasFine) add('fine', logical[9], 602, 602,
    { west: logical[11] * 5 - 180, north: 90 - logical[12] * 5, cellsPerDegree: 60, blendDegrees: .5 });
  for (const [name, offset] of [['actor', d], ...(shape.version === 4 ? [['camera', shape.cameraDescriptorOffset]] : [])]) {
    add(name, logical[offset + 2], logical[offset + 11], logical[offset + 15],
      { descriptorOffset: offset, frame: Object.freeze(Array.from(logical.subarray(offset + 4, offset + 36))) });
  }
  const logicalBytes = Buffer.allocUnsafe(logical.byteLength);
  for (let i = 0; i < logical.length; i++) logicalBytes.writeFloatLE(logical[i], i * 4);
  const snapshot = Object.freeze({ version: shape.version, shape, sources: Object.freeze(sources),
    actorMoatCells: shape.version === 4 ? logical[d + 38] : null,
    logicalFloats: logical.length, allocationFloats: p.length,
    logicalSha256: createHash('sha256').update(logicalBytes).digest('hex'),
    indexBytes: Object.values(sources).reduce((n, s) => n + s.hierarchy.stats.indexBytes, 0),
    sourceBytes: Object.values(sources).reduce((n, s) => n + s.hierarchy.stats.sourceBytes, 0),
    portableWgslCertificate: false, mappingCertificate: false, published: false });
  ownedSnapshots.add(snapshot);
  return snapshot;
}

/** Caller supplies source-grid and weight support, NOT a certified world node. */
export function composeCapturedSupport(snapshot, support) {
  if (!ownedSnapshots.has(snapshot) || !support || typeof support !== 'object' || Array.isArray(support)) throw Error('Owned snapshot and support object required');
  const roles = Object.keys(snapshot.sources), allowed = [...roles, 'actorWeight',
    ...(snapshot.sources.fine ? ['fineWeight'] : []), ...(snapshot.version === 4 ? ['cameraWeight', 'actorMask'] : [])];
  if (Object.keys(support).some(key => !allowed.includes(key)) || roles.some(role => !Object.hasOwn(support, role))) throw Error('Complete source support required');
  const spec = { version: snapshot.version, parent: [0, 0], actor: [0, 0], actorWeight: support.actorWeight };
  if (snapshot.version === 4) Object.assign(spec, { camera: [0, 0], cameraWeight: support.cameraWeight, actorMask: support.actorMask });
  // Validate weights through the one canonical interval implementation before IO.
  composeHeightInterval(spec);
  if (snapshot.sources.fine) composeHeightInterval({ version: 3, parent: [0, 0], actor: [0, 0], actorWeight: support.fineWeight });
  const ranges = {};
  for (const role of roles) {
    const range = snapshot.sources[role].hierarchy.range(support[role]);
    if (!range) return null;
    ranges[role] = range;
  }
  let parent = ranges.coarse.sampleF64Bounds;
  if (ranges.fine) parent = composeHeightInterval({ version: 3, parent,
    actor: ranges.fine.sampleF64Bounds, actorWeight: support.fineWeight }).f64;
  Object.assign(spec, { parent, actor: ranges.actor.sampleF64Bounds });
  if (snapshot.version === 4) spec.camera = ranges.camera.sampleF64Bounds;
  const result = composeHeightInterval(spec);
  return Object.freeze({ ...result, f64: Object.freeze(result.f64), f32: Object.freeze(result.f32),
    logicalSha256: snapshot.logicalSha256, sourceRanges: Object.freeze(ranges), published: false });
}

export function snapshotCapturedRelief(bytes, options) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.subarray(0, 8).toString() !== 'AIRSPC01') throw Error('Captured relief framing');
  const size = bytes.readUInt32LE(8), payloadSize = bytes.readUInt32LE(12);
  if (!size || size > 16 * 1024 * 1024 || bytes.length !== 16 + size + payloadSize) throw Error('Captured relief extent');
  const meta = JSON.parse(bytes.subarray(16, 16 + size));
  if (meta?.schemaVersion !== 1 || meta.kind !== 'single-frame-specular-capture') throw Error('Captured relief schema');
  const resources = Array.isArray(meta.inputs) ? meta.inputs.filter(r => r?.id === 'group0:18') : [];
  if (resources?.length !== 1) throw Error('Unique captured relief buffer required');
  const resource = resources[0], part = resource.parts?.[0];
  if (resource.descriptor?.kind !== 'buffer' || resource.descriptor.offset !== 0 || !Array.isArray(resource.parts) || resource.parts.length !== 1
      || !Number.isInteger(part?.offset) || !Number.isInteger(part.byteLength) || part.offset < 0
      || part.byteLength < 260 || part.byteLength > 128 * 1024 * 1024 || part.byteLength % 4
      || part.offset + part.byteLength > payloadSize || !Number.isSafeInteger(resource.descriptor.size)
      || resource.descriptor.size !== part.byteLength) throw Error('Captured relief resource extent');
  const raw = bytes.subarray(16 + size + part.offset, 16 + size + part.offset + part.byteLength);
  const packet = new Float32Array(raw.length / 4);
  for (let i = 0; i < packet.length; i++) packet[i] = raw.readFloatLE(i * 4);
  return Object.freeze({ captureSha256: createHash('sha256').update(bytes).digest('hex'),
    allocationSha256: createHash('sha256').update(raw).digest('hex'),
    snapshot: prepareCapturedHeightHierarchies(packet, options) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw Error('Usage: SOURCE.airspc');
  const bytes = readFileSync(process.argv[2]), start = Date.now(), result = snapshotCapturedRelief(bytes), s = result.snapshot;
  console.log(JSON.stringify({ captureSha256: result.captureSha256, allocationSha256: result.allocationSha256,
    logicalSha256: s.logicalSha256, version: s.version, logicalFloats: s.logicalFloats, allocationFloats: s.allocationFloats,
    indexBytes: s.indexBytes, sourceBytes: s.sourceBytes, prepareWallMs: Date.now() - start,
    sources: Object.values(s.sources).map(source => ({ name: source.name, ...source.hierarchy.stats })),
    mappingCertificate: false, portableWgslCertificate: false, published: false }, null, 2));
}
