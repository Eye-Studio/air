const DEFAULT_BUFFER_LIMIT = 256 * 1024 * 1024;
const U32_MAX = 0xffffffff;
const plans = new WeakSet();

function positiveInteger(value, name, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw RangeError(`${name} must be a positive safe integer <= ${max}`);
  }
}

/** Pure, view-local plan; the caller owns GPU limits, submission and retirement. */
export function planIndirectContinuation({ width, height, tileWidth = 64,
  tileHeight = 64, alignment = 256, maxTiles = 4096,
  maxBufferSize = DEFAULT_BUFFER_LIMIT } = {}) {
  positiveInteger(width, 'width', 2 ** 24);
  positiveInteger(height, 'height', 2 ** 24);
  positiveInteger(tileWidth, 'tileWidth', 4096);
  positiveInteger(tileHeight, 'tileHeight', 4096);
  if (tileWidth * tileHeight > 4096) throw RangeError('tile area exceeds 4096 pixels');
  positiveInteger(alignment, 'alignment', 65536);
  if (alignment < 16 || (alignment & (alignment - 1)) !== 0) {
    throw RangeError('alignment must be a power of two in 16..65536');
  }
  positiveInteger(maxTiles, 'maxTiles');
  positiveInteger(maxBufferSize, 'maxBufferSize');
  const columns = Math.ceil(width / tileWidth);
  const rows = Math.ceil(height / tileHeight);
  const tileCount = columns * rows;
  if (!Number.isSafeInteger(tileCount) || tileCount > maxTiles) {
    throw RangeError('tileCount exceeds maxTiles');
  }
  const uniformStride = Math.ceil(32 / alignment) * alignment;
  const uniformBytes = tileCount * uniformStride;
  // All four planes have this size; validate before allocating even tile metadata.
  if (!Number.isSafeInteger(uniformBytes) || uniformBytes > maxBufferSize ||
      (tileCount - 1) * uniformStride > U32_MAX) {
    throw RangeError('uniformBytes exceeds maxBufferSize or dynamic offset range');
  }
  const tiles = [];
  for (let y = 0; y < height; y += tileHeight) {
    for (let x = 0; x < width; x += tileWidth) {
      const w = Math.min(tileWidth, width - x);
      const h = Math.min(tileHeight, height - y);
      const pixels = w * h;
      tiles.push(Object.freeze({ origin: Object.freeze([x, y]),
        size: Object.freeze([w, h]), pixels, lanes: 4 * pixels,
        sunSlots: 48 * pixels, hitSlots: 8 * pixels,
        offset: tiles.length * uniformStride }));
    }
  }
  const plan = Object.freeze({ width, height, tileCount, uniformStride,
    uniformBytes, tiles: Object.freeze(tiles) });
  plans.add(plan);
  return plan;
}

/** Return cloned layouts plus binding-sorted role arrays indexed by group. */
export function withIndirectTileUniforms(stage) {
  const bindGroups = structuredClone(stage.bindGroups);
  const dynamicRoles = bindGroups.map(() => []);
  for (const [groupIndex, group] of bindGroups.entries()) {
    for (const entry of [...group.entries].sort((a, b) => a.binding - b.binding)) {
      if (entry.buffer?.type !== 'uniform') continue;
      const selected = (groupIndex === 2 && [4, 7, 8, 11].includes(entry.binding)) ||
        (groupIndex === 3 && entry.binding === 3);
      entry.buffer.hasDynamicOffset = selected;
      if (selected) {
        const role = stage.resources[`${groupIndex}:${entry.binding}`];
        if (typeof role !== 'string' || !role) throw TypeError('Missing dynamic uniform resource role');
        dynamicRoles[groupIndex].push(role);
      }
    }
  }
  return { ...stage, bindGroups, dynamicRoles };
}

/** Little-endian WGSL records; viewport is the clipped tile, not the full view. */
export function packIndirectContinuationUniforms(plan, tagBase) {
  if (!plans.has(plan)) throw TypeError('Expected an immutable indirect continuation plan');
  positiveInteger(tagBase, 'tagBase', U32_MAX);
  if (tagBase + plan.tileCount - 1 > U32_MAX) throw RangeError('tile tags wrap u32');
  const result = Object.fromEntries(['tile', 'viewAdmission', 'sunAdmission', 'hitAdmission']
    .map(role => [role, new Uint8Array(plan.uniformBytes)]));
  const views = Object.fromEntries(Object.entries(result)
    .map(([role, bytes]) => [role, new DataView(bytes.buffer)]));
  const write = (role, offset, words) => words.forEach((word, index) =>
    views[role].setUint32(offset + index * 4, word, true));
  for (const [index, tile] of plan.tiles.entries()) {
    const tag = tagBase + index;
    write('tile', tile.offset, [...tile.origin, ...tile.size, tag, 0, 0, 0]);
    for (const [role, count] of [['viewAdmission', tile.lanes],
      ['sunAdmission', tile.sunSlots], ['hitAdmission', tile.hitSlots]]) {
      write(role, tile.offset, [count, tag, ...tile.size]);
    }
  }
  return result;
}
