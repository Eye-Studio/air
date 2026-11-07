// Tools-only packet contract; a tag identifies one immutable source/frame bundle.
export const RELIEF_DOMAIN_CACHE_ABI = Object.freeze({ headerStride: 64, recordStride: 32, admissionBytes: 16,
  queriesBinding: 0, consumerRecordsBinding: 6, statsBinding: 7, recoveryBinding: 8,
  headersBinding: 9, admissionBinding: 10, producerRecordsBinding: 11 });
export const reliefDomainCacheTypesWGSL = `
struct QaDomainCacheHeader { origin: vec4f, direction: vec4f, lattice: vec4f, tags: vec4u, }
struct QaDomainCacheRecord { intervalField: vec4f, tags: vec4u, }
struct QaDomainCacheAdmission { frameTag: u32, sourceTag: u32, queryCount: u32, slotsPerQuery: u32, }
@group(3) @binding(9) var<storage,read> qaDomainHeaders: array<QaDomainCacheHeader>;
@group(3) @binding(10) var<uniform> qaDomainAdmission: QaDomainCacheAdmission;
`;
export function encodeReliefDomainCacheAdmission({ frameTag, sourceTag, queryCount, slotsPerQuery }) {
  if (![frameTag, sourceTag].every(v => Number.isSafeInteger(v) && v > 0 && v <= 0xffffffff)
    || !Number.isSafeInteger(queryCount) || queryCount < 1 || queryCount > 65536
    || !Number.isSafeInteger(slotsPerQuery) || slotsPerQuery < 1 || slotsPerQuery > 128) throw TypeError('Bounded nonzero domain cache identity required');
  const bytes = Buffer.alloc(16);
  [frameTag, sourceTag, queryCount, slotsPerQuery].forEach((v, i) => bytes.writeUInt32LE(v, i * 4));
  return bytes;
}
