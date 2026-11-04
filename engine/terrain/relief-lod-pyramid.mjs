const MAX_SIZE = 1025;
const MODEL = 'bilinear-f64-normalized-v1';
const privateLevels = new WeakMap();

function validateShape(grid) {
  if (!grid || !(grid.heights instanceof Float32Array)) throw TypeError('LOD heights must be Float32Array');
  const { width, height, heights } = grid;
  if (![width, height].every(n => Number.isInteger(n) && n >= 2 && n <= MAX_SIZE)
    || heights.length !== width * height) throw RangeError('LOD grid dimensions');
  return { width, height, heights };
}

function sample(grid, u, v) {
  const x = u * (grid.width - 1), y = v * (grid.height - 1);
  const ix = Math.min(Math.floor(x), grid.width - 2), iy = Math.min(Math.floor(y), grid.height - 2);
  const fx = x - ix, fy = y - iy, offset = iy * grid.width + ix;
  const a = grid.heights[offset] * (1 - fx) + grid.heights[offset + 1] * fx;
  const b = grid.heights[offset + grid.width] * (1 - fx) + grid.heights[offset + grid.width + 1] * fx;
  return a * (1 - fy) + b * fy;
}

/** Tool-side model sampler; normalized coordinates include both endpoints. */
export function sampleReliefLod(level, u, v) {
  if (![u, v].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) throw RangeError('LOD coordinates');
  const value = sample(privateLevels.get(level) ?? validateShape(level), u, v);
  if (!Number.isFinite(value)) throw RangeError('LOD sample is not finite');
  return value;
}

function publish(grid, statistics, cellErrors, cellHeights) {
  // Typed arrays cannot be frozen: expose snapshots, never the authoritative field.
  const level = Object.freeze({ width: grid.width, height: grid.height, model: MODEL,
    ...statistics, get heights() { return grid.heights.slice(); },
    get cellErrorBoundsM() { return cellErrors.slice(); },
    get cellHeightBoundsM() { return cellHeights.slice(); } });
  privateLevels.set(level, grid);
  return level;
}

function knots(a, b) {
  const values = new Set();
  for (const count of [a, b]) for (let i = 0; i < count; i++) values.add(i / (count - 1));
  return [...values].sort((x, y) => x - y);
}

function residual(source, coarse) {
  const xs = knots(source.width, coarse.width), ys = knots(source.height, coarse.height);
  const cellErrors = new Float64Array((coarse.width - 1) * (coarse.height - 1));
  const cellHeights = new Float64Array(cellErrors.length * 2);
  for (let i = 0; i < cellErrors.length; i++) {
    cellHeights[2 * i] = Infinity;
    cellHeights[2 * i + 1] = -Infinity;
  }
  const incident = (coordinate, count) => {
    const scaled = coordinate * (count - 1), guard = 8 * Number.EPSILON * count;
    return [Math.max(0, Math.min(count - 2, Math.floor(scaled - guard))),
      Math.max(0, Math.min(count - 2, Math.floor(scaled + guard)))];
  };
  const columns = xs.map(u => incident(u, coarse.width));
  const rows = ys.map(v => incident(v, coarse.height));
  let maximum = 0, boundary = 0;
  // Their difference is bilinear on each overlay cell. Absolute extrema occur
  // at overlay corners, including coarse knots NOT present in an even source grid.
  for (let j = 0; j < ys.length; j++) for (let i = 0; i < xs.length; i++) {
    const original = sample(source, xs[i], ys[j]), approximation = sample(coarse, xs[i], ys[j]);
    const difference = Math.abs(original - approximation);
    maximum = Math.max(maximum, difference);
    // A knot on a coarse edge contributes to BOTH closed neighboring cells.
    for (let cy = rows[j][0]; cy <= rows[j][1]; cy++) for (let cx = columns[i][0]; cx <= columns[i][1]; cx++) {
      const index = cy * (coarse.width - 1) + cx;
      cellErrors[index] = Math.max(cellErrors[index], difference);
      cellHeights[2 * index] = Math.min(cellHeights[2 * index], original, approximation);
      cellHeights[2 * index + 1] = Math.max(cellHeights[2 * index + 1], original, approximation);
    }
    if (!i || !j || i === xs.length - 1 || j === ys.length - 1) boundary = Math.max(boundary, difference);
  }
  return { maximum, boundary, cellErrors, cellHeights };
}

function padHeights(bounds, margin) {
  for (let i = 0; i < bounds.length; i += 2) {
    bounds[i] -= margin;
    bounds[i + 1] += margin;
  }
  return bounds;
}

/**
 * Offline continuous-bilinear height model, in metres. Not a WGSL-f32, spherical
 * projection, blend/seam, normal, visibility or first-root certificate. No IO or
 * automatic runtime selection. Every coarser level is compared to the original.
 */
export function buildReliefLodPyramid(input, { maxLevels = 16 } = {}) {
  if (!Number.isInteger(maxLevels) || maxLevels < 1 || maxLevels > 16) throw RangeError('LOD level budget');
  const shape = validateShape(input);
  const source = { width: shape.width, height: shape.height, heights: shape.heights.slice() };
  let maximumHeight = 1;
  for (const value of source.heights) {
    if (!Number.isFinite(value)) throw RangeError('LOD height is not finite');
    maximumHeight = Math.max(maximumHeight, Math.abs(value));
  }
  const margin = 128 * Number.EPSILON * Math.max(source.width, source.height) * maximumHeight;
  const originalBounds = residual(source, source);
  const levels = [publish(source, { errorBoundM: 0, measuredResidualM: 0,
    roundoffMarginM: 0, boundaryErrorBoundM: 0, heightBoundsPaddingM: margin },
  originalBounds.cellErrors, padHeights(originalBounds.cellHeights, margin))];
  let previous = source;
  while (levels.length < maxLevels && (previous.width > 2 || previous.height > 2)) {
    const width = Math.ceil((previous.width - 1) / 2) + 1;
    const height = Math.ceil((previous.height - 1) / 2) + 1;
    const coarse = { width, height, heights: new Float32Array(width * height) };
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      coarse.heights[j * width + i] = sample(source, i / (width - 1), j / (height - 1));
    }
    const error = residual(source, coarse), last = levels.at(-1);
    for (let i = 0; i < error.cellErrors.length; i++) error.cellErrors[i] += margin;
    levels.push(publish(coarse, {
      measuredResidualM: error.maximum, roundoffMarginM: margin,
      errorBoundM: Math.max(last.errorBoundM, error.maximum + margin),
      boundaryErrorBoundM: Math.max(last.boundaryErrorBoundM, error.boundary + margin),
      heightBoundsPaddingM: margin,
    }, error.cellErrors, padHeights(error.cellHeights, margin)));
    previous = coarse;
  }
  return Object.freeze(levels);
}
