const RAD = Math.PI / 180;
const wrap = degrees => ((degrees % 360) + 540) % 360 - 180;
const smooth = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const vector = v => v?.length === 3 && Array.from(v).every(Number.isFinite);

/** Owned point samples. Acquisition/integrity checks belong to the host loader. */
export function createPointHeightField(bytes, metadata, { blendCells = 32 } = {}) {
  const { width, height } = metadata || {};
  // Copy descriptors as well as heights: later caller mutation must not change a field generation.
  const origin = Array.isArray(metadata?.origin) ? [...metadata.origin] : metadata?.origin;
  const step = Array.isArray(metadata?.step) ? [...metadata.step] : metadata?.step;
  if (metadata?.grid !== 'PixelIsPoint' || metadata.dataType !== 'float32-le'
    || metadata.horizontalCrs !== 4326 || metadata.verticalCrs !== 3855
    || metadata.units !== 'metres') throw TypeError('Point height field CRS/format');
  if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)
    || !(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) || bytes.byteLength !== width * height * 4
    || !Array.isArray(origin) || origin.length !== 2 || !origin.every(Number.isFinite)
    || origin[0] < -180 || origin[0] > 180
    || !Array.isArray(step) || step.length !== 2 || !step.every(Number.isFinite)
    || !(step[0] > 0 && step[1] < 0)
    || !Number.isFinite(blendCells)
    || !(blendCells >= 1 && blendCells <= Math.min(width - 1, height - 1) / 2)) {
    throw RangeError('Point height field geometry');
  }
  const spanX = (width - 1) * step[0], spanY = (height - 1) * step[1];
  if (!(spanX <= 5 && -spanY <= 5) || origin[1] > 85 || origin[1] + spanY < -85) {
    throw RangeError('Point height field local nonpolar domain');
  }
  const center = Object.freeze([wrap(origin[0] + spanX / 2), origin[1] + spanY / 2]);
  const meshMetadata = { width, height, grid: metadata.grid, dataType: metadata.dataType,
    horizontalCrs: metadata.horizontalCrs, verticalCrs: metadata.verticalCrs, units: metadata.units };
  const data = new Float32Array(width * height);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let minimum = Infinity, maximum = -Infinity, maximumDx = 0, maximumDy = 0;
  for (let i = 0; i < data.length; i++) {
    const value = view.getFloat32(i * 4, true);
    if (!Number.isFinite(value) || value < -12000 || value > 10000) throw RangeError('Point height field elevation');
    data[i] = value;
    minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
    if (i % width) maximumDx = Math.max(maximumDx, Math.abs(value - data[i - 1]));
    if (i >= width) maximumDy = Math.max(maximumDy, Math.abs(value - data[i - width]));
  }
  const halfX = (width - 1) / 2, halfY = (height - 1) / 2;
  function coordinate(latitude, longitude) {
    if (![latitude, longitude].every(Number.isFinite) || Math.abs(latitude) > 90) throw RangeError('Point height field coordinate');
    return [halfX + wrap(longitude - center[0]) / step[0], halfY + (latitude - center[1]) / step[1]];
  }
  function sampleGrid(x, y) {
    // Snap f64 noise at exact point-grid boundaries, not absent source neighbors.
    if (Math.abs(x - Math.round(x)) < 1e-9) x = Math.round(x);
    if (Math.abs(y - Math.round(y)) < 1e-9) y = Math.round(y);
    if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return null;
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const right = Math.min(width - 1, ix + 1), bottom = Math.min(height - 1, iy + 1);
    const a = data[iy * width + ix] * (1 - fx) + data[iy * width + right] * fx;
    const b = data[bottom * width + ix] * (1 - fx) + data[bottom * width + right] * fx;
    return Object.freeze({ height: a * (1 - fy) + b * fy,
      weight: smooth(Math.min(x, width - 1 - x) / blendCells)
        * smooth(Math.min(y, height - 1 - y) / blendCells) });
  }
  return Object.freeze({ width, height, center, step: Object.freeze([...step]), blendCells,
    minimum, maximum, maximumNeighborDelta: Object.freeze([maximumDx, maximumDy]),
    horizontalCrs: 4326, verticalCrs: 3855,
    coordinate, sample(latitude, longitude) { return sampleGrid(...coordinate(latitude, longitude)); },
    copySamples: () => data.slice(),
    snapshotMeshSource() {
      const bytes=new Uint8Array(data.byteLength),view=new DataView(bytes.buffer);
      for(let i=0;i<data.length;i++)view.setFloat32(i*4,data[i],true);
      return { kind: 'point-field', bytes,
        metadata: { ...meshMetadata, origin: [...origin], step: [...step] }, blendCells };
    },
    /** Frame is per render origin, not a static absolute-ECEF GPU packet. */
    frame({ radius, bodyCenter, renderOrigin }) {
      if (!(Number.isFinite(radius) && radius > 12000) || !vector(bodyCenter) || !vector(renderOrigin)) {
        throw RangeError('Point height field spherical frame');
      }
      const phi = center[1] * RAD, lambda = center[0] * RAD;
      const s = Math.sin(phi), c = Math.cos(phi), sl = Math.sin(lambda), cl = Math.cos(lambda);
      const up = [c * sl, s, c * cl], east = [cl, 0, -sl], north = [-s * sl, c, -s * cl];
      const frame = new Float32Array(32);
      frame.set(up.map((v, i) => (bodyCenter[i] - renderOrigin[i]) + radius * v), 0);
      frame[3] = radius;
      frame.set(east, 4); frame[7] = width;
      frame.set(north, 8); frame[11] = height;
      frame.set(up, 12); frame[15] = blendCells;
      frame.set([halfX, halfY, 1 / (step[0] * RAD), 1 / (step[1] * RAD)], 16);
      frame.set([s, c, minimum, maximum], 20);
      frame.set([maximumDx, maximumDy, 0, 0], 24);
      frame.set([1, 3855, 0, 0], 28);
      if (!frame.every(Number.isFinite)) throw RangeError('Point height field frame overflow');
      return frame;
    },
  });
}

/** Stable local angular delta; avoids subtracting two large absolute latitudes. */
export function pointFieldFrameCoordinate(frame, position) {
  if (!(frame instanceof Float32Array) || frame.length !== 32 || frame[28] !== 1
    || frame[29] !== 3855 || !frame.every(Number.isFinite) || !vector(position)) throw TypeError('Point height field frame query');
  const q = position.map((v, i) => v - frame[i]);
  const dot = offset => q.reduce((sum, v, i) => sum + v * frame[offset + i], 0);
  const x = dot(4), y = dot(8), z = frame[3] + dot(12), s = frame[20], c = frame[21];
  const horizontal = c * z - s * y;
  if (!(horizontal > 0)) return null;
  // Rationalized sqrt(h*h+x*x)-h retains the second-order meridian correction.
  const correction = x * x / (Math.hypot(horizontal, x) + horizontal);
  return [frame[16] + Math.atan2(x, horizontal) * frame[18],
    frame[17] + Math.atan2(y - s * correction, z + c * correction) * frame[19]];
}
