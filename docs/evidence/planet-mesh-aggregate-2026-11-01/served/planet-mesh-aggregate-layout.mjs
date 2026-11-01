const INDEX_LIMIT = 2 ** 24;
const MAX_BLAS_NODES = 2 * 131072 - 1;
const ownedLayouts = new WeakSet();
const align = value => Math.ceil(value / 64) * 64;
function integer(value, min, max, name) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw RangeError('Planet aggregate ' + name);
}
function sourceGeneration(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024 || /[\x00-\x1f]/.test(value)) {
    throw TypeError('Planet aggregate source generation');
  }
}
function payload(value, length, name) {
  if (!(value instanceof Float32Array) || !(value.buffer instanceof ArrayBuffer)
    || value.length !== length || !value.every(Number.isFinite)) throw TypeError('Planet aggregate ' + name + ' payload');
}

/** Pure allocation contract: terrain prefix, per-view header/TLAS/descriptors,
 * then one shared BLAS region. No terrain or geometry payload is copied here.
 */
export function createPlanetMeshAggregateLayout({ terrainFloats, geometryFloats, chunkCount,
  sourceGeneration: generation, viewSlots = 3, maxBufferBytes = 128 * 1024 * 1024 } = {}) {
  integer(terrainFloats, 1, INDEX_LIMIT - 1, 'terrain floats');
  integer(geometryFloats, 1, INDEX_LIMIT - 1, 'geometry floats');
  integer(chunkCount, 1, 4096, 'chunk count');
  integer(viewSlots, 1, 3, 'view slots');
  integer(maxBufferBytes, 1, Number.MAX_SAFE_INTEGER, 'buffer budget');
  sourceGeneration(generation);
  const nodeCount = 2 * chunkCount - 1;
  const viewRegionFloats = align(16 + nodeCount * 8 + chunkCount * 8);
  const firstView = align(terrainFloats);
  const viewOffsets = Object.freeze(Array.from({ length: viewSlots }, (_, i) => firstView + i * viewRegionFloats));
  const geometryBase = align(firstView + viewSlots * viewRegionFloats);
  const totalFloats = geometryBase + geometryFloats, totalBytes = totalFloats * 4;
  if (totalFloats >= INDEX_LIMIT || totalBytes > maxBufferBytes) throw RangeError('Planet aggregate buffer budget/f32 index limit');
  const layout = Object.freeze({ terrainFloats, geometryFloats, chunkCount, nodeCount,
    sourceGeneration: generation, viewSlots, viewRegionFloats, viewOffsets, geometryBase, totalFloats, totalBytes });
  ownedLayouts.add(layout);
  return layout;
}

function validateTlas(data, layout) {
  const ends = new Uint32Array(layout.nodeCount), chunks = new Set();
  for (let node = layout.nodeCount - 1; node >= 0; node--) {
    const at = node * 8, escape = data[at + 3], chunk = data[at + 7];
    integer(escape, node + 1, layout.nodeCount, 'TLAS escape');
    for (let k = 0; k < 3; k++) {
      if (data[at + k] > data[at + 4 + k]) throw RangeError('Planet aggregate TLAS bounds');
    }
    if (chunk >= 0) {
      integer(chunk, 0, layout.chunkCount - 1, 'TLAS chunk');
      if (escape !== node + 1 || chunks.has(chunk)) throw RangeError('Planet aggregate TLAS leaf coverage');
      chunks.add(chunk);
    } else {
      if (chunk !== -1) throw RangeError('Planet aggregate TLAS internal id');
      const left = node + 1, right = ends[left];
      if (left >= layout.nodeCount || !right || right >= layout.nodeCount || ends[right] !== escape) {
        throw RangeError('Planet aggregate TLAS binary topology');
      }
      for (const child of [left, right]) for (let k = 0; k < 3; k++) {
        if (data[at + k] > data[child * 8 + k] || data[at + 4 + k] < data[child * 8 + 4 + k]) {
          throw RangeError('Planet aggregate TLAS parent bounds');
        }
      }
    }
    ends[node] = escape;
  }
  if (ends[0] !== layout.nodeCount || chunks.size !== layout.chunkCount) throw RangeError('Planet aggregate TLAS full coverage');
}

function validateDescriptors(data, layout) {
  const ranges = [];
  for (let chunk = 0; chunk < layout.chunkCount; chunk++) {
    const at = chunk * 8, nodes = data[at + 3], base = data[at + 4];
    integer(nodes, 1, MAX_BLAS_NODES, 'BLAS node count');
    integer(base, 0, layout.geometryFloats - 1, 'BLAS triangle base');
    if (nodes % 2 !== 1) throw RangeError('Planet aggregate BLAS binary node count');
    const start = base - nodes * 8, end = base + ((nodes + 1) / 2) * 16;
    if (start < 0 || end > layout.geometryFloats) throw RangeError('Planet aggregate BLAS geometry range');
    if (data[at + 5] !== 0 || data[at + 6] !== 0 || data[at + 7] !== 0) {
      throw RangeError('Planet aggregate descriptor reserved fields');
    }
    ranges.push({ start, end });
  }
  ranges.sort((a, b) => a.start - b.start);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].start < ranges[i - 1].end) throw RangeError('Planet aggregate overlapping BLAS ranges');
  }
}

/** Descriptor triangle bases stay relative to the shared geometry region, as
 * produced by createPlanetMeshRayScene. Header node/descriptor bases are absolute
 * aggregate float offsets. Generation is a view ticket, not the source string.
 */
export function packPlanetMeshAggregateView(layout, frame, { slot, generation } = {}) {
  if (!ownedLayouts.has(layout)) throw TypeError('Planet aggregate owned layout required');
  integer(slot, 0, layout.viewSlots - 1, 'view slot');
  integer(generation, 1, INDEX_LIMIT - 1, 'ticket generation');
  if (frame?.generation !== layout.sourceGeneration) throw TypeError('Planet aggregate stale source generation');
  if (frame.nodeCount !== layout.nodeCount) throw RangeError('Planet aggregate frame node count');
  payload(frame.tlas, layout.nodeCount * 8, 'TLAS');
  payload(frame.descriptors, layout.chunkCount * 8, 'descriptors');
  validateTlas(frame.tlas, layout);
  validateDescriptors(frame.descriptors, layout);
  const headerOffset = layout.viewOffsets[slot], nodeBase = headerOffset + 16;
  const descriptorBase = nodeBase + layout.nodeCount * 8;
  const data = new Float32Array(layout.viewRegionFloats);
  data.set([638217, 1, generation, layout.nodeCount, layout.chunkCount, nodeBase, descriptorBase,
    layout.geometryBase, layout.geometryFloats, slot, layout.terrainFloats, layout.totalFloats, 0, 0, 0, 0]);
  data.set(frame.tlas, 16);
  data.set(frame.descriptors, 16 + layout.nodeCount * 8);
  return Object.freeze({ headerOffset, data });
}
