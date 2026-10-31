import { prepareHeightRangeQuery } from './height-range-query.mjs';

const MAX_BYTES = 128 * 1024 * 1024;
const typed = Object.getPrototypeOf(Float32Array.prototype);
const lengthOf = Object.getOwnPropertyDescriptor(typed, 'length').get;
const bufferOf = Object.getOwnPropertyDescriptor(typed, 'buffer').get;
function data(object, key) {
  const descriptor = object && Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw TypeError('Expected own data property: ' + key);
  return descriptor.value;
}
function record(object, keys) {
  if (!object || typeof object !== 'object' || Reflect.ownKeys(object).length !== keys.length) {
    throw TypeError('Invalid height range pack record');
  }
  return Object.fromEntries(keys.map(key => [key, data(object, key)]));
}
function array(input, limit) {
  if (!Array.isArray(input)) throw TypeError('Height range pack array required');
  const length = data(input, 'length');
  if (length < 1 || length > limit || Reflect.ownKeys(input).length !== length + 1) {
    throw RangeError('Height range pack array extent');
  }
  return Array.from({ length }, (_, i) => data(input, String(i)));
}

/** Research serialization only, not an admitted renderer/storage ABI.
 * Typed arrays are independently owned but mutable by the receiver. Levels use
 * vec4u records [width,height,absoluteOffsetPairs,cellSpan]; tree levelOffset is
 * a record index. Combined typed output is bounded to 128 MiB. Validation owns
 * an additional temporary copy via prepareHeightRangeQuery, not GPU memory.
 */
export function packHeightRangePyramids(entries) {
  let rangeFloats = 0, levelRecords = 0;
  const snapshots = array(entries, 8).map(entry => {
    const { pyramid, nodeWidth, nodeHeight } = record(entry, ['pyramid', 'nodeWidth', 'nodeHeight']);
    if (![nodeWidth, nodeHeight].every(n => Number.isInteger(n) && n >= 2 && n <= 1025)) {
      throw RangeError('Node dimensions must be integers in 2..1025');
    }
    const input = record(pyramid, ['values', 'levels']);
    const levels = array(input.levels, 11).map(level => Object.freeze(record(level,
      ['cellSpan', 'width', 'height', 'offsetFloats'])));
    if (!(input.values instanceof Float32Array) || !ArrayBuffer.isView(input.values)) {
      throw TypeError('Height range values must be Float32Array');
    }
    const buffer = bufferOf.call(input.values);
    if (typeof SharedArrayBuffer !== 'undefined' && buffer instanceof SharedArrayBuffer) {
      throw TypeError('Shared height range values are not snapshot-safe');
    }
    let width = nodeWidth - 1, height = nodeHeight - 1, expected = 0;
    for (;;) {
      expected += width * height * 2;
      if (width === 1 && height === 1) break;
      width = Math.ceil(width / 2); height = Math.ceil(height / 2);
    }
    if (lengthOf.call(input.values) !== expected) throw RangeError('Invalid pyramid data extent');
    rangeFloats += expected; levelRecords += levels.length;
    if (rangeFloats * 4 + levelRecords * 16 > MAX_BYTES) throw RangeError('Combined height range pack budget');
    const values = new Float32Array(expected);
    Float32Array.prototype.set.call(values, input.values);
    return { pyramid: Object.freeze({ values, levels: Object.freeze(levels) }), nodeWidth, nodeHeight };
  });
  // All packing below reads only private snapshots, never caller storage after
  // validation. Shared validation checks every exact reduction and layout.
  for (const item of snapshots) prepareHeightRangeQuery(item.pyramid, item.nodeWidth, item.nodeHeight);
  const ranges = new Float32Array(rangeFloats), levels = new Uint32Array(levelRecords * 4), trees = [];
  let floatOffset = 0, levelOffset = 0;
  for (const item of snapshots) {
    ranges.set(item.pyramid.values, floatOffset);
    for (const [i, level] of item.pyramid.levels.entries()) {
      levels.set([level.width, level.height, (floatOffset + level.offsetFloats) / 2, level.cellSpan], (levelOffset + i) * 4);
    }
    trees.push(Object.freeze({ levelOffset, levelCount: item.pyramid.levels.length,
      cellWidth: item.nodeWidth - 1, cellHeight: item.nodeHeight - 1 }));
    floatOffset += item.pyramid.values.length; levelOffset += item.pyramid.levels.length;
  }
  return Object.freeze({ ranges, levels, trees: Object.freeze(trees) });
}
