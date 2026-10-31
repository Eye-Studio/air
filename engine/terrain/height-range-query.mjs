function ownData(object, key) {
  const property = object && Object.getOwnPropertyDescriptor(object, key);
  if (!property || !Object.hasOwn(property, 'value')) throw TypeError('Expected own data property: ' + key);
  return property.value;
}

/**
 * Validate once and own a private copy of values and level metadata, then query
 * half-open integer BILINEAR CELL rectangles. The maximum values copy costs
 * 11,184,808 bytes, in addition to the caller's pyramid. Preparation is O(data).
 * Checks structure, finite ordered ranges and exact parent reductions; it cannot
 * authenticate base ranges against original nodes that are not supplied here.
 * visitedNodes counts intersecting hierarchy nodes examined, including partial
 * parents; disjoint nodes are not counted. No geometry/GPU/performance contract.
 */
export function prepareHeightRangeQuery(pyramid, nodeWidth, nodeHeight) {
  if (![nodeWidth, nodeHeight].every(n => Number.isInteger(n) && n >= 2 && n <= 1025)) {
    throw RangeError('Node dimensions must be integers in 2..1025');
  }
  const input = ownData(pyramid, 'values'), descriptors = ownData(pyramid, 'levels');
  if (!(input instanceof Float32Array) || !Array.isArray(descriptors)) throw TypeError('Invalid height range pyramid');
  const levels = [];
  let width = nodeWidth - 1, height = nodeHeight - 1, cellSpan = 1, offsetFloats = 0;
  for (;;) {
    const descriptor = ownData(descriptors, levels.length);
    const expected = { cellSpan, width, height, offsetFloats };
    if (!descriptor || typeof descriptor !== 'object' || Reflect.ownKeys(descriptor).length !== 4) {
      throw TypeError('Invalid level descriptor');
    }
    for (const key of Object.keys(expected)) {
      if (ownData(descriptor, key) !== expected[key]) throw RangeError('Invalid level layout: ' + key);
    }
    levels.push(Object.freeze(expected));
    offsetFloats += width * height * 2;
    if (width === 1 && height === 1) break;
    width = Math.ceil(width / 2); height = Math.ceil(height / 2); cellSpan *= 2;
  }
  if (descriptors.length !== levels.length || input.length !== offsetFloats) throw RangeError('Invalid pyramid data extent');
  const values = new Float32Array(input);
  for (let i = 0; i < values.length; i += 2) {
    const minimum = values[i], maximum = values[i + 1];
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum)
      || minimum < -12000 || maximum > 10000 || minimum > maximum
      || (Object.is(minimum, 0) && Object.is(maximum, -0))) throw RangeError('Invalid height range');
  }
  for (let i = 1; i < levels.length; i++) {
    const child = levels[i - 1], parent = levels[i];
    for (let y = 0; y < parent.height; y++) for (let x = 0; x < parent.width; x++) {
      let minimum = Infinity, maximum = -Infinity;
      for (let yy = 2 * y; yy < Math.min(2 * y + 2, child.height); yy++) {
        for (let xx = 2 * x; xx < Math.min(2 * x + 2, child.width); xx++) {
          const at = child.offsetFloats + (yy * child.width + xx) * 2;
          minimum = Math.min(minimum, values[at]); maximum = Math.max(maximum, values[at + 1]);
        }
      }
      const at = parent.offsetFloats + (y * parent.width + x) * 2;
      if (!Object.is(values[at], minimum) || !Object.is(values[at + 1], maximum)) {
        throw RangeError('Inconsistent parent height range');
      }
    }
  }
  Object.freeze(levels);
  function rectangle(bounds) {
    const minX = ownData(bounds, 'minX'), minY = ownData(bounds, 'minY');
    const maxX = ownData(bounds, 'maxX'), maxY = ownData(bounds, 'maxY');
    if (![minX, minY, maxX, maxY].every(Number.isInteger)
      || minX < 0 || minY < 0 || maxX > nodeWidth - 1 || maxY > nodeHeight - 1
      || minX >= maxX || minY >= maxY) throw RangeError('Invalid nonempty cell rectangle');
    return { minX, minY, maxX, maxY };
  }
  function query(bounds) {
    const { minX, minY, maxX, maxY } = rectangle(bounds);
    let minimum = Infinity, maximum = -Infinity, visitedNodes = 0;
    const stack = [[levels.length - 1, 0, 0]];
    while (stack.length) {
      const [i, x, y] = stack.pop(), level = levels[i];
      const x0 = x * level.cellSpan, y0 = y * level.cellSpan;
      const x1 = Math.min(nodeWidth - 1, x0 + level.cellSpan);
      const y1 = Math.min(nodeHeight - 1, y0 + level.cellSpan);
      if (x1 <= minX || y1 <= minY || x0 >= maxX || y0 >= maxY) continue;
      visitedNodes++;
      if (minX <= x0 && minY <= y0 && maxX >= x1 && maxY >= y1) {
        const at = level.offsetFloats + (y * level.width + x) * 2;
        minimum = Math.min(minimum, values[at]); maximum = Math.max(maximum, values[at + 1]);
      } else {
        const child = levels[i - 1];
        for (let yy = 2 * y; yy < Math.min(2 * y + 2, child.height); yy++) {
          for (let xx = 2 * x; xx < Math.min(2 * x + 2, child.width); xx++) stack.push([i - 1, xx, yy]);
        }
      }
    }
    return Object.freeze({ min: minimum, max: maximum, visitedNodes });
  }
  // A wider bound from one aligned ancestor avoids a traversal stack. Consumers
  // choose the accuracy/cost tradeoff; neither query changes the height field.
  Object.defineProperty(query, 'ancestor', { value(bounds) {
    const { minX, minY, maxX, maxY } = rectangle(bounds);
    const index = 32 - Math.clz32((minX ^ (maxX - 1)) | (minY ^ (maxY - 1)));
    const level = levels[index];
    const x = Math.floor(minX / level.cellSpan), y = Math.floor(minY / level.cellSpan);
    const at = level.offsetFloats + (y * level.width + x) * 2;
    return Object.freeze({ min: values[at], max: values[at + 1], visitedNodes: 1, level: index,
      coveredCells: Object.freeze({ minX: x * level.cellSpan, minY: y * level.cellSpan,
        maxX: Math.min(nodeWidth - 1, (x + 1) * level.cellSpan),
        maxY: Math.min(nodeHeight - 1, (y + 1) * level.cellSpan) }) });
  } });
  return Object.freeze(query);
}

/** One-off convenience query; repeated queries should share a prepared closure. */
export function queryHeightRange(pyramid, nodeWidth, nodeHeight, bounds) {
  return prepareHeightRangeQuery(pyramid, nodeWidth, nodeHeight)(bounds);
}
