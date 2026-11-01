// engine/terrain/relief-tile.mjs
var TILE_CELLS = 300;
var TILE_SIZE = 302;
var TILE_BYTES = 32 + TILE_SIZE * TILE_SIZE * 4;
var MAGIC = "AIRTILE1";
var WIDTH = 21600;
var HEIGHT = 10800;
function wrappedLongitude(lon) {
  if (!Number.isFinite(lon)) throw new RangeError("relief tile longitude");
  const reduced = lon % 360;
  return reduced < -180 ? reduced + 360 : reduced >= 180 ? reduced - 360 : reduced;
}
function tileKey(x, y) {
  return `relief60/${x}/${y}`;
}
function validateTile(x, y) {
  if (!Number.isInteger(x) || x < 0 || x >= 72 || !Number.isInteger(y) || y < 0 || y >= 36) throw new RangeError("relief tile indices");
}
function validateHeight(value) {
  if (!Number.isFinite(value) || value < -12e3 || value > 1e4) {
    throw new RangeError("relief tile elevation");
  }
  return value;
}
function reliefTileAt(lat, lon) {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new RangeError("relief tile latitude");
  const wrapped = wrappedLongitude(lon);
  const x = Math.max(0, Math.min(71, Math.floor((wrapped + 180) / 5)));
  const y = Math.max(0, Math.min(35, Math.floor((90 - lat) / 5)));
  return Object.freeze({ x, y, key: tileKey(x, y) });
}
function encodeReliefTile({ x, y, values, northPole, southPole } = {}) {
  validateTile(x, y);
  if (!(Array.isArray(values) || ArrayBuffer.isView(values) && !(values instanceof DataView)) || values.length !== TILE_SIZE * TILE_SIZE) throw new RangeError("relief tile dimensions");
  validateHeight(northPole);
  validateHeight(southPole);
  const bytes = new Uint8Array(TILE_BYTES);
  const view = new DataView(bytes.buffer);
  bytes.set(Array.from(MAGIC, (char) => char.charCodeAt(0)));
  view.setUint32(8, 1, true);
  view.setUint32(12, x, true);
  view.setUint32(16, y, true);
  view.setFloat32(20, northPole, true);
  view.setFloat32(24, southPole, true);
  for (let i = 0; i < values.length; i++) view.setFloat32(32 + i * 4, validateHeight(values[i]), true);
  return bytes;
}
function decodeReliefTile(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== TILE_BYTES) throw new RangeError("relief tile bytes");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(0, 8)) !== MAGIC || view.getUint32(8, true) !== 1 || view.getUint32(28, true) !== 0) {
    throw new RangeError("relief tile header/datum");
  }
  const x = view.getUint32(12, true), y = view.getUint32(16, true);
  validateTile(x, y);
  const northPole = validateHeight(view.getFloat32(20, true));
  const southPole = validateHeight(view.getFloat32(24, true));
  const elevations = new Float32Array(TILE_SIZE * TILE_SIZE);
  for (let i = 0; i < elevations.length; i++) elevations[i] = validateHeight(view.getFloat32(32 + i * 4, true));
  function sampleHeight(lat, lon) {
    const tile = reliefTileAt(lat, lon);
    if (tile.x !== x || tile.y !== y) throw new RangeError("relief tile coordinate outside tile");
    const gx = (wrappedLongitude(lon) + 180) / 360 * WIDTH - 0.5;
    const rawY = (90 - lat) / 180 * HEIGHT - 0.5;
    const gy = Math.max(0, Math.min(HEIGHT - 1, rawY));
    const localX = gx - x * TILE_CELLS + 1;
    const localY = gy - y * TILE_CELLS + 1;
    const ix = Math.floor(localX), iy = Math.floor(localY);
    const fx = localX - ix, fy = localY - iy;
    const row = (cy) => elevations[cy * TILE_SIZE + ix] * (1 - fx) + elevations[cy * TILE_SIZE + ix + 1] * fx;
    if (rawY < 0) return northPole + (row(iy) - northPole) * (rawY + 0.5) * 2;
    if (rawY > HEIGHT - 1) return southPole + (row(iy) - southPole) * (HEIGHT - 0.5 - rawY) * 2;
    return row(iy) * (1 - fy) + row(iy + 1) * fy;
  }
  return Object.freeze({ x, y, key: tileKey(x, y), verticalDatum: "EGM2008", verticalCrs: 3855, sampleHeight });
}

// engine/terrain/relief-bound-contract.mjs
function globalReliefBoundContract(elevations, width, height, radius2) {
  let northPole = 0, southPole = 0;
  for (let x = 0; x < width; x++) {
    northPole += elevations[x] / width;
    southPole += elevations[(height - 1) * width + x] / width;
  }
  let minimum = Infinity, maximum = -Infinity, northDerivative = 0, eastDerivative = 0;
  const dAngle = Math.PI / height;
  for (let y = 0; y < height; y++) {
    let rowEast = 0, rowNorth = 0;
    for (let x = 0; x < width; x++) {
      const value = elevations[y * width + x];
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
      rowEast = Math.max(rowEast, Math.abs(value - elevations[y * width + (x + 1) % width]));
      if (y + 1 < height) rowNorth = Math.max(rowNorth, Math.abs(value - elevations[(y + 1) * width + x]));
      if (y === 0) northDerivative = Math.max(northDerivative, 2 * Math.abs(value - northPole) / dAngle);
      if (y === height - 1) northDerivative = Math.max(northDerivative, 2 * Math.abs(value - southPole) / dAngle);
    }
    northDerivative = Math.max(northDerivative, rowNorth / dAngle);
    const edge = Math.max(0.5, Math.min(y - 0.5, height - y - 1.5));
    eastDerivative = Math.max(eastDerivative, rowEast / (dAngle * Math.sin(edge * dAngle)));
  }
  const innerRadius = radius2 + minimum;
  if (innerRadius <= radius2 * 0.5) throw RangeError("global relief radial domain");
  const bound = Math.fround(Math.sqrt(1 + (northDerivative ** 2 + eastDerivative ** 2) / innerRadius ** 2) * 1.0001);
  return Object.freeze({ minimum, maximum, bound, northPole: Math.fround(northPole), southPole: Math.fround(southPole) });
}
function fineReliefBoundContract(values, parent, radius2, y) {
  const width = TILE_CELLS * 2 + 2, blend = 0.5;
  let minimum = Infinity, maximum = -Infinity, dx = 0, dy = 0;
  for (let j = 0; j < width; j++) for (let i = 0; i < width; i++) {
    const n = j * width + i, v = values[n];
    minimum = Math.min(minimum, v);
    maximum = Math.max(maximum, v);
    if (i) dx = Math.max(dx, Math.abs(v - values[n - 1]));
    if (j) dy = Math.max(dy, Math.abs(v - values[n - width]));
  }
  const radians = Math.PI / 180;
  const maxLat = Math.max(Math.abs(90 - y * 5), Math.abs(90 - (y + 2) * 5));
  const cosine = Math.cos(maxLat * radians), inner = radius2 + Math.min(parent.minimum, minimum);
  const cell = radians / 60;
  const fineSlope = Math.hypot(dx / cosine, dy) / (cell * inner);
  const parentSlope = Math.sqrt(Math.max(0, parent.bound ** 2 - 1));
  const difference = Math.max(Math.abs(maximum - parent.minimum), Math.abs(minimum - parent.maximum));
  const blendSlope = 1.5 * Math.hypot(1 / cosine, 1) * difference / (blend * radians * inner);
  const slope = Math.max(fineSlope, parentSlope) + blendSlope;
  return Object.freeze({
    minimum: Math.min(parent.minimum, minimum),
    maximum: Math.max(parent.maximum, maximum),
    bound: Math.fround(Math.sqrt(1 + slope * slope) * 1.0002)
  });
}

// engine/terrain/global-relief.mjs
var magic = "AIRDEM01";
var headerBytes = 32;
function decodeGlobalRelief(bytes) {
  if (!(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) || bytes.byteLength < headerBytes) throw new RangeError("global relief bytes/shared storage");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(0, 8)) !== magic || view.getUint32(8, true) !== 1 || view.getUint32(20, true) !== 3855 || view.getUint32(24, true) !== 0 || view.getUint32(28, true) !== 0) throw new RangeError("global relief header/datum");
  const width = view.getUint32(12, true), height = view.getUint32(16, true);
  if (width < 2 || width > 4320 || height < 2 || height > 2160 || width !== height * 2 || bytes.byteLength !== headerBytes + width * height * 4) throw new RangeError("global relief dimensions");
  const elevations = new Float32Array(width * height);
  for (let i = 0; i < elevations.length; i++) {
    const value = view.getFloat32(headerBytes + i * 4, true);
    if (!Number.isFinite(value) || value < -12e3 || value > 1e4) throw new RangeError("global relief elevation");
    elevations[i] = value;
  }
  let northPole = 0, southPole = 0;
  for (let x = 0; x < width; x++) {
    northPole += elevations[x] / width;
    southPole += elevations[(height - 1) * width + x] / width;
  }
  function sampleHeight(lat, lon) {
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 1e9) throw new RangeError("global relief latitude/longitude");
    const normalized = ((lon + 180) % 360 + 360) % 360;
    const x = normalized / 360 * width - 0.5;
    const rawY = (90 - lat) / 180 * height - 0.5;
    const y = Math.max(0, Math.min(height - 1, rawY));
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const read = (cx, cy) => elevations[cy * width + (cx % width + width) % width];
    const row = (cy) => read(ix, cy) * (1 - fx) + read(ix + 1, cy) * fx;
    if (rawY < 0) return northPole + (row(0) - northPole) * (rawY + 0.5) * 2;
    if (rawY > height - 1) return southPole + (row(height - 1) - southPole) * (height - 0.5 - rawY) * 2;
    return row(iy) * (1 - fy) + row(Math.min(height - 1, iy + 1)) * fy;
  }
  function gpuPacket(radius2) {
    if (!Number.isFinite(radius2) || radius2 < 1e5) throw new RangeError("global relief body radius");
    const { minimum, maximum, bound } = globalReliefBoundContract(elevations, width, height, radius2);
    const packet = new Float32Array(16 + elevations.length);
    packet.set([1, 1, width, height, minimum, maximum, bound, northPole, southPole]);
    packet.set(elevations, 16);
    return packet;
  }
  return Object.freeze({
    width,
    height,
    verticalDatum: "EGM2008",
    verticalCrs: 3855,
    coverage: "global",
    sampleHeight,
    gpuPacket,
    snapshotMeshSource: () => ({ kind: "global", bytes: encodeGlobalRelief(width, height, elevations) })
  });
}
function encodeGlobalRelief(width, height, elevations) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || width > 4320 || height < 2 || height > 2160 || width !== 2 * height || elevations?.length !== width * height) {
    throw new RangeError("global relief dimensions");
  }
  const bytes = new Uint8Array(headerBytes + width * height * 4), view = new DataView(bytes.buffer);
  bytes.set(Array.from(magic, (char) => char.charCodeAt(0)));
  [1, width, height, 3855].forEach((value, i) => view.setUint32(8 + i * 4, value, true));
  for (let i = 0; i < elevations.length; i++) {
    const value = Math.fround(elevations[i]);
    if (!Number.isFinite(value) || value < -12e3 || value > 1e4) throw new RangeError("global relief elevation");
    view.setFloat32(headerBytes + i * 4, value, true);
  }
  return bytes;
}

// engine/terrain/fine-relief.mjs
var FINE_SIZE = TILE_CELLS * 2 + 2;
var BLEND = 0.5;
var wrap = (value) => (value % 360 + 360) % 360;
var smooth = (value) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
function createFineRelief(base, bytes, { x, y, radius: radius2 } = {}) {
  if (base?.verticalCrs !== 3855 || base?.coverage !== "global" || typeof base.sampleHeight !== "function" || typeof base.gpuPacket !== "function") throw TypeError("fine relief global parent");
  if (!Number.isInteger(x) || x < 0 || x >= 72 || !Number.isInteger(y) || y < 1 || y > 33 || !Array.isArray(bytes) || bytes.length !== 4) throw RangeError("fine relief window");
  const sources = bytes.map((data2, i) => {
    if (!(data2 instanceof Uint8Array) || !(data2.buffer instanceof ArrayBuffer)) throw TypeError("fine relief owned tile storage");
    const tile = decodeReliefTile(data2);
    if (tile.x !== (x + i % 2) % 72 || tile.y !== y + Math.floor(i / 2)) throw RangeError("fine relief tile address");
    return new DataView(data2.buffer, data2.byteOffset, data2.byteLength);
  });
  const meshPoles = sources.map((view) => [view.getFloat32(20, true), view.getFloat32(24, true)]);
  const at = (tile, cx, cy) => sources[tile].getFloat32(32 + (cy * TILE_SIZE + cx) * 4, true);
  for (let row = 0; row < TILE_SIZE; row++) for (let h = 0; h < 2; h++) {
    for (const pair of [[0, 1], [2, 3]]) if (at(pair[0], TILE_CELLS + h, row) !== at(pair[1], h, row)) throw Error("fine relief east halo");
    for (const pair of [[0, 2], [1, 3]]) if (at(pair[0], row, TILE_CELLS + h) !== at(pair[1], row, h)) throw Error("fine relief south halo");
  }
  const values = new Float32Array(FINE_SIZE * FINE_SIZE);
  for (let j = 0; j < FINE_SIZE; j++) for (let i = 0; i < FINE_SIZE; i++) {
    const right = i > TILE_CELLS, bottom = j > TILE_CELLS;
    const v = at(Number(right) + 2 * Number(bottom), i - Number(right) * TILE_CELLS, j - Number(bottom) * TILE_CELLS);
    const n = j * FINE_SIZE + i;
    values[n] = v;
  }
  const parent = base.gpuPacket(radius2), offset = parent.length;
  const packet = new Float32Array(offset + values.length);
  packet.set(parent);
  packet.set(values, offset);
  const bounds = fineReliefBoundContract(
    values,
    { minimum: parent[4], maximum: parent[5], bound: parent[6] },
    radius2,
    y
  );
  packet[4] = bounds.minimum;
  packet[5] = bounds.maximum;
  packet[6] = bounds.bound;
  if (!(packet[6] >= 1 && packet[6] <= 1e4)) throw RangeError("fine relief trace bound");
  packet.set([offset, FINE_SIZE, x, y, BLEND, 10800, 0], 9);
  function sampleHeight(lat, lon) {
    const coarse = base.sampleHeight(lat, lon);
    const east = wrap(lon + 180 - x * 5), south = 90 - y * 5 - lat;
    if (east >= 10 || south <= 0 || south >= 10) return coarse;
    const weight = smooth(Math.min(east, 10 - east) / BLEND) * smooth(Math.min(south, 10 - south) / BLEND);
    if (!weight) return coarse;
    const gx = east * 60 + 0.5, gy = south * 60 + 0.5;
    const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
    const row = (cy) => values[cy * FINE_SIZE + ix] * (1 - fx) + values[cy * FINE_SIZE + ix + 1] * fx;
    const fine = row(iy) * (1 - fy) + row(iy + 1) * fy;
    return coarse + (fine - coarse) * weight;
  }
  return Object.freeze({
    ...base,
    sampleHeight,
    detail: Object.freeze({ x, y, size: FINE_SIZE, blendDegrees: BLEND }),
    snapshotMeshSource() {
      if (typeof base.snapshotMeshSource !== "function") throw TypeError("fine relief mesh source parent");
      const tiles = meshPoles.map(([northPole, southPole], tile) => {
        const right = tile % 2, bottom = Math.floor(tile / 2), samples = new Float32Array(TILE_SIZE * TILE_SIZE);
        for (let j = 0; j < TILE_SIZE; j++) for (let i = 0; i < TILE_SIZE; i++) samples[j * TILE_SIZE + i] = values[(j + bottom * TILE_CELLS) * FINE_SIZE + i + right * TILE_CELLS];
        return encodeReliefTile({ x: (x + right) % 72, y: y + bottom, values: samples, northPole, southPole });
      });
      return { kind: "fine", base: base.snapshotMeshSource(), tiles, x, y, radius: radius2 };
    },
    gpuPacket(bodyRadius) {
      if (bodyRadius !== radius2) throw RangeError("fine relief radius changed");
      return packet.slice();
    }
  });
}

// engine/terrain/point-height-field.mjs
var RAD = Math.PI / 180;
var wrap2 = (degrees) => (degrees % 360 + 540) % 360 - 180;
var smooth2 = (x) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
var vector = (v) => v?.length === 3 && Array.from(v).every(Number.isFinite);
function createPointHeightField(bytes, metadata, { blendCells = 32 } = {}) {
  const { width, height } = metadata || {};
  const origin = Array.isArray(metadata?.origin) ? [...metadata.origin] : metadata?.origin;
  const step = Array.isArray(metadata?.step) ? [...metadata.step] : metadata?.step;
  if (metadata?.grid !== "PixelIsPoint" || metadata.dataType !== "float32-le" || metadata.horizontalCrs !== 4326 || metadata.verticalCrs !== 3855 || metadata.units !== "metres") throw TypeError("Point height field CRS/format");
  if (![width, height].every((n) => Number.isInteger(n) && n >= 3 && n <= 1025) || !(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) || bytes.byteLength !== width * height * 4 || !Array.isArray(origin) || origin.length !== 2 || !origin.every(Number.isFinite) || origin[0] < -180 || origin[0] > 180 || !Array.isArray(step) || step.length !== 2 || !step.every(Number.isFinite) || !(step[0] > 0 && step[1] < 0) || !Number.isFinite(blendCells) || !(blendCells >= 1 && blendCells <= Math.min(width - 1, height - 1) / 2)) {
    throw RangeError("Point height field geometry");
  }
  const spanX = (width - 1) * step[0], spanY = (height - 1) * step[1];
  if (!(spanX <= 5 && -spanY <= 5) || origin[1] > 85 || origin[1] + spanY < -85) {
    throw RangeError("Point height field local nonpolar domain");
  }
  const center = Object.freeze([wrap2(origin[0] + spanX / 2), origin[1] + spanY / 2]);
  const meshMetadata = {
    width,
    height,
    grid: metadata.grid,
    dataType: metadata.dataType,
    horizontalCrs: metadata.horizontalCrs,
    verticalCrs: metadata.verticalCrs,
    units: metadata.units
  };
  const data2 = new Float32Array(width * height);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let minimum = Infinity, maximum = -Infinity, maximumDx = 0, maximumDy = 0;
  for (let i = 0; i < data2.length; i++) {
    const value = view.getFloat32(i * 4, true);
    if (!Number.isFinite(value) || value < -12e3 || value > 1e4) throw RangeError("Point height field elevation");
    data2[i] = value;
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
    if (i % width) maximumDx = Math.max(maximumDx, Math.abs(value - data2[i - 1]));
    if (i >= width) maximumDy = Math.max(maximumDy, Math.abs(value - data2[i - width]));
  }
  const halfX = (width - 1) / 2, halfY = (height - 1) / 2;
  function coordinate(latitude, longitude) {
    if (![latitude, longitude].every(Number.isFinite) || Math.abs(latitude) > 90) throw RangeError("Point height field coordinate");
    return [halfX + wrap2(longitude - center[0]) / step[0], halfY + (latitude - center[1]) / step[1]];
  }
  function sampleGrid(x, y) {
    if (Math.abs(x - Math.round(x)) < 1e-9) x = Math.round(x);
    if (Math.abs(y - Math.round(y)) < 1e-9) y = Math.round(y);
    if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return null;
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const right = Math.min(width - 1, ix + 1), bottom = Math.min(height - 1, iy + 1);
    const a = data2[iy * width + ix] * (1 - fx) + data2[iy * width + right] * fx;
    const b = data2[bottom * width + ix] * (1 - fx) + data2[bottom * width + right] * fx;
    return Object.freeze({
      height: a * (1 - fy) + b * fy,
      weight: smooth2(Math.min(x, width - 1 - x) / blendCells) * smooth2(Math.min(y, height - 1 - y) / blendCells)
    });
  }
  return Object.freeze({
    width,
    height,
    center,
    step: Object.freeze([...step]),
    blendCells,
    minimum,
    maximum,
    maximumNeighborDelta: Object.freeze([maximumDx, maximumDy]),
    horizontalCrs: 4326,
    verticalCrs: 3855,
    coordinate,
    sample(latitude, longitude) {
      return sampleGrid(...coordinate(latitude, longitude));
    },
    copySamples: () => data2.slice(),
    snapshotMeshSource() {
      const bytes2 = new Uint8Array(data2.byteLength), view2 = new DataView(bytes2.buffer);
      for (let i = 0; i < data2.length; i++) view2.setFloat32(i * 4, data2[i], true);
      return {
        kind: "point-field",
        bytes: bytes2,
        metadata: { ...meshMetadata, origin: [...origin], step: [...step] },
        blendCells
      };
    },
    /** Frame is per render origin, not a static absolute-ECEF GPU packet. */
    frame({ radius: radius2, bodyCenter, renderOrigin }) {
      if (!(Number.isFinite(radius2) && radius2 > 12e3) || !vector(bodyCenter) || !vector(renderOrigin)) {
        throw RangeError("Point height field spherical frame");
      }
      const phi = center[1] * RAD, lambda = center[0] * RAD;
      const s = Math.sin(phi), c = Math.cos(phi), sl = Math.sin(lambda), cl = Math.cos(lambda);
      const up = [c * sl, s, c * cl], east = [cl, 0, -sl], north = [-s * sl, c, -s * cl];
      const frame = new Float32Array(32);
      frame.set(up.map((v, i) => bodyCenter[i] - renderOrigin[i] + radius2 * v), 0);
      frame[3] = radius2;
      frame.set(east, 4);
      frame[7] = width;
      frame.set(north, 8);
      frame[11] = height;
      frame.set(up, 12);
      frame[15] = blendCells;
      frame.set([halfX, halfY, 1 / (step[0] * RAD), 1 / (step[1] * RAD)], 16);
      frame.set([s, c, minimum, maximum], 20);
      frame.set([maximumDx, maximumDy, 0, 0], 24);
      frame.set([1, 3855, 0, 0], 28);
      if (!frame.every(Number.isFinite)) throw RangeError("Point height field frame overflow");
      return frame;
    }
  });
}

// engine/terrain/point-relief.mjs
var RAD2 = Math.PI / 180;
var POINT_RELIEF_DESCRIPTOR_FLOATS = 40;
function createPointRelief(parent, field, { radius: radius2 } = {}) {
  if (parent?.coverage !== "global" || parent.verticalCrs !== 3855 || typeof parent.sampleHeight !== "function" || typeof parent.gpuPacket !== "function" || typeof field?.sample !== "function" || typeof field.frame !== "function" || field.verticalCrs !== 3855 || !Number.isFinite(radius2) || radius2 < 1e5) {
    throw TypeError("Point relief parent/field/radius");
  }
  const base = parent.gpuPacket(radius2);
  if (!(base instanceof Float32Array) || ![1, 2].includes(base[0]) || base[1] !== 1 || !base.every(Number.isFinite)) throw RangeError("Point relief parent packet");
  const minimum = Math.min(base[4], field.minimum), maximum = Math.max(base[5], field.maximum);
  const inner = radius2 + minimum;
  const halfLat = (field.height - 1) * Math.abs(field.step[1]) * RAD2 / 2;
  const halfLon = (field.width - 1) * field.step[0] * RAD2 / 2;
  const cosine = Math.cos(Math.abs(field.center[1]) * RAD2 + halfLat);
  const parentSlope = Math.sqrt(Math.max(0, base[6] ** 2 - 1));
  const fineSlope = Math.hypot(
    field.maximumNeighborDelta[0] / (field.step[0] * RAD2 * cosine),
    field.maximumNeighborDelta[1] / (Math.abs(field.step[1]) * RAD2)
  ) / inner;
  const samples = field.copySamples();
  let delta = 0;
  for (let y = 0; y < field.height; y++) for (let x = 0; x < field.width; x++) {
    const lat = field.center[1] + (y - (field.height - 1) / 2) * field.step[1];
    const lon = field.center[0] + (x - (field.width - 1) / 2) * field.step[0];
    delta = Math.max(delta, Math.abs(samples[y * field.width + x] - parent.sampleHeight(lat, lon)));
  }
  delta += parentSlope * (radius2 + maximum) * Math.hypot(...field.step.map((v) => v * RAD2));
  const blendSlope = 1.5 * delta / (field.blendCells * inner) * Math.hypot(1 / (field.step[0] * RAD2 * cosine), 1 / (Math.abs(field.step[1]) * RAD2));
  const bound = Math.fround(Math.hypot(1, Math.max(parentSlope, fineSlope) + blendSlope) * 1.0002);
  const supportRadius = Math.fround(radius2 * (halfLat + halfLon) + Math.max(Math.abs(minimum), Math.abs(maximum)) + 4);
  if (!(cosine > 0 && inner > 0 && bound >= 1 && bound <= 1e4 && Number.isFinite(supportRadius))) {
    throw RangeError("Point relief trace bounds");
  }
  const descriptor = base.length, dataOffset = descriptor + POINT_RELIEF_DESCRIPTOR_FLOATS;
  const packet = new Float32Array(dataOffset + samples.length);
  packet.set(base);
  packet[0] = 3;
  packet[15] = descriptor;
  packet[4] = minimum;
  packet[5] = maximum;
  packet[6] = bound;
  packet.set([base[0], base[15], dataOffset, base[6]], descriptor);
  packet.set(field.frame({ radius: radius2, bodyCenter: [0, 0, 0], renderOrigin: [0, 0, 0] }), descriptor + 4);
  packet[descriptor + 36] = supportRadius;
  packet.set(samples, dataOffset);
  return Object.freeze({
    ...parent,
    parentRelief: parent,
    pointField: field,
    snapshotMeshSource() {
      if (typeof parent.snapshotMeshSource !== "function" || typeof field.snapshotMeshSource !== "function") {
        throw TypeError("Point relief mesh source parent/field");
      }
      return { kind: "point", parent: parent.snapshotMeshSource(), field: field.snapshotMeshSource(), radius: radius2 };
    },
    traceFieldForBall: void 0,
    traceStepBound(lat, lon, distance) {
      const [x, y] = field.coordinate(lat, lon);
      const outsideX = Math.max(-x, x - field.width + 1, 0);
      const outsideY = Math.max(-y, y - field.height + 1, 0);
      if (outsideX > 0 || outsideY > 0) {
        const latitudeGap = Math.min(Math.PI / 2, outsideY * Math.abs(field.step[1]) * RAD2);
        const longitudeGap = Math.asin(Math.cos(lat * RAD2) * Math.sin(Math.min(Math.PI / 2, outsideX * field.step[0] * RAD2)));
        return { bound: base[6], maxStep: distance * Math.sin(Math.max(latitudeGap, longitudeGap)) };
      }
      const dx = Math.min(x, field.width - 1 - x) - field.blendCells;
      const dy = Math.min(y, field.height - 1 - y) - field.blendCells;
      if (!(dx > 0 && dy > 0)) return null;
      const latitudeAngle = dy * Math.abs(field.step[1]) * RAD2;
      const longitudeAngle = Math.asin(Math.cos(lat * RAD2) * Math.sin(dx * field.step[0] * RAD2));
      return {
        bound: Math.min(bound, Math.hypot(1, fineSlope) * 1.0002),
        maxStep: distance * Math.sin(Math.min(latitudeAngle, longitudeAngle))
      };
    },
    pointBounds: Object.freeze({ delta, supportRadius }),
    pointFrames: (frame) => field.frame({ radius: radius2, ...frame }),
    sampleHeight(lat, lon) {
      const original = parent.sampleHeight(lat, lon), sample = field.sample(lat, lon);
      return sample ? original + (sample.height - original) * sample.weight : original;
    },
    gpuPacket(bodyRadius, frame) {
      if (bodyRadius !== radius2) throw RangeError("Point relief radius changed");
      const result = packet.slice();
      if (frame) result.set(field.frame({ radius: radius2, ...frame }), descriptor + 4);
      return result;
    }
  });
}
function composePointReliefCamera(primary, camera, { radius: radius2, moatCells = 16 } = {}) {
  if (!primary?.pointField || !camera?.pointField || primary.cameraPointField || camera.cameraPointField || !Number.isInteger(moatCells) || moatCells < 1 || moatCells > 64) throw TypeError("Point relief camera fields/moat");
  const parent = primary.parentRelief, actor = primary.pointField, field = camera.pointField;
  if (actor === field) return primary;
  const cameraLayer = createPointRelief(parent, field, { radius: radius2 });
  const a = primary.gpuPacket(radius2), b = cameraLayer.gpuPacket(radius2);
  const d = a[15], c = a.length, cameraDescriptor = b[15];
  const packet = new Float32Array(c + b.length - cameraDescriptor);
  packet.set(a);
  packet.set(b.subarray(cameraDescriptor), c);
  packet[0] = 4;
  packet[d + 37] = c;
  packet[d + 38] = moatCells;
  packet[d + 39] = a[6];
  packet[c + 2] = c + POINT_RELIEF_DESCRIPTOR_FLOATS;
  packet[4] = Math.min(a[4], b[4]);
  packet[5] = Math.max(a[5], b[5]);
  const inner = radius2 + packet[4];
  const cosine = Math.cos((Math.abs(actor.center[1]) + ((actor.height - 1) / 2 + moatCells) * Math.abs(actor.step[1])) * RAD2);
  const moatSlope = 1.5 * cameraLayer.pointBounds.delta / (moatCells * inner) * Math.hypot(1 / (actor.step[0] * RAD2 * cosine), 1 / (Math.abs(actor.step[1]) * RAD2));
  const slope = Math.sqrt(Math.max(0, a[6] ** 2 - 1)) + Math.sqrt(Math.max(0, b[6] ** 2 - 1)) + Math.sqrt(Math.max(0, a[d + 3] ** 2 - 1)) + moatSlope;
  packet[6] = Math.fround(Math.hypot(1, slope) * 1.0002);
  if (!(packet[6] >= 1 && packet[6] <= 1e4 && cosine > 0)) throw RangeError("Point relief camera trace bounds");
  const smooth4 = (t) => {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  };
  function mask(lat, lon) {
    const [x, y] = actor.coordinate(lat, lon);
    return smooth4(Math.hypot(
      Math.max(-x, x - actor.width + 1, 0),
      Math.max(-y, y - actor.height + 1, 0)
    ) / moatCells);
  }
  function pointFrames(frame) {
    const result = new Float32Array(64);
    result.set(actor.frame({ radius: radius2, ...frame }));
    result.set(field.frame({ radius: radius2, ...frame }), 32);
    return result;
  }
  return Object.freeze({
    ...primary,
    cameraPointField: field,
    pointFrames,
    snapshotMeshSource() {
      if ([parent, actor, field].some((source) => typeof source.snapshotMeshSource !== "function")) {
        throw TypeError("Point camera mesh source parent/fields");
      }
      return {
        kind: "point-camera",
        parent: parent.snapshotMeshSource(),
        actor: actor.snapshotMeshSource(),
        camera: field.snapshotMeshSource(),
        moatCells,
        radius: radius2
      };
    },
    traceFieldForBall: void 0,
    traceStepBound: void 0,
    sampleHeight(lat, lon) {
      const height = primary.sampleHeight(lat, lon), sample = field.sample(lat, lon);
      if (!sample) return height;
      return height + (sample.height - parent.sampleHeight(lat, lon)) * sample.weight * mask(lat, lon);
    },
    gpuPacket(bodyRadius, frame) {
      if (bodyRadius !== radius2) throw RangeError("Point relief radius changed");
      const result = packet.slice();
      if (frame) {
        const frames = pointFrames(frame);
        result.set(frames.subarray(0, 32), d + 4);
        result.set(frames.subarray(32), c + 4);
      }
      return result;
    }
  });
}

// engine/terrain/relief-interests.mjs
var FINE_SIZE2 = 602;
var BLEND2 = 0.5;
var wrap3 = (value) => (value % 360 + 360) % 360;
var smooth3 = (value) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
function withCameraTraceField(result, primary, camera, radius2) {
  if (result === primary || !primary.detail || !camera || typeof camera.sampleHeight !== "function") return result;
  const detail = primary.detail, point = primary.pointField;
  const supports = [{
    latitude: 85 - detail.y * 5,
    longitude: -175 + detail.x * 5,
    halfLat: 5 + BLEND2,
    halfLon: 5 + BLEND2
  }];
  if (point) supports.push({
    latitude: point.center[1],
    longitude: point.center[0],
    // Covers the largest permitted actor moat, not merely the point samples.
    halfLat: ((point.height - 1) / 2 + 64) * Math.abs(point.step[1]),
    halfLon: ((point.width - 1) / 2 + 64) * Math.abs(point.step[0])
  });
  const wrapped = Object.freeze({
    ...result,
    traceFieldForBall(origin, distance) {
      const r = Math.hypot(origin.x, origin.y, origin.z);
      if (!(r > distance && distance >= 0 && Number.isFinite(distance))) return wrapped;
      const radians = Math.PI / 180, angle = Math.asin(distance / r);
      const latitude = Math.asin(Math.max(-1, Math.min(1, origin.y / r))) / radians;
      const longitude = Math.atan2(origin.x, origin.z) / radians;
      const halfLat = angle / radians;
      const halfLon = Math.abs(latitude) + halfLat >= 90 ? 180 : Math.asin(Math.min(1, Math.sin(angle) / Math.cos(latitude * radians))) / radians;
      const disjoint = supports.every((support) => Math.abs(latitude - support.latitude) > halfLat + support.halfLat + 1e-9 || Math.abs(wrap3(longitude - support.longitude + 180) - 180) > halfLon + support.halfLon + 1e-9);
      return disjoint ? camera : wrapped;
    }
  });
  return wrapped;
}
function requireField(field, label) {
  if (!field || typeof field.sampleHeight !== "function" || typeof field.gpuPacket !== "function") {
    throw TypeError(`${label} relief field`);
  }
}
function withMeshInterestSource(result, overview, primary, camera, radius2) {
  if (result === primary) return result;
  return Object.freeze({ ...result, snapshotMeshSource() {
    if ([overview, primary, camera].some((source) => typeof source?.snapshotMeshSource !== "function")) {
      throw TypeError("Relief interests mesh source fields");
    }
    return {
      kind: "interests",
      overview: overview.snapshotMeshSource(),
      primary: primary.snapshotMeshSource(),
      camera: camera.snapshotMeshSource(),
      radius: radius2
    };
  } });
}
function requireDetail(detail, label) {
  if (!detail || !Number.isInteger(detail.x) || detail.x < 0 || detail.x >= 72 || !Number.isInteger(detail.y) || detail.y < 1 || detail.y > 33 || detail.size !== FINE_SIZE2 || detail.blendDegrees !== BLEND2) {
    throw RangeError(`${label} fine detail`);
  }
}
function requireV1FinePacket(packet, detail, label) {
  if (!(packet instanceof Float32Array) || packet.length < 16) throw RangeError(`${label} GPU packet`);
  if (packet[0] === 2) throw RangeError(`${label} nested v2`);
  const offset = packet[9];
  if (packet[0] !== 1 || packet[1] !== 1 || !Number.isFinite(offset) || offset !== 16 + packet[2] * packet[3] || packet[2] !== packet[3] * 2 || !Number.isInteger(packet[2]) || !Number.isInteger(packet[3]) || packet[2] < 2 || packet[2] > 4320 || packet[3] < 2 || packet[3] > 2160 || packet[4] < -12e3 || packet[5] > 1e4 || packet[4] > packet[5] || packet[6] < 1 || packet[6] > 1e4 || packet.length !== offset + FINE_SIZE2 * FINE_SIZE2 || packet[10] !== FINE_SIZE2 || packet[11] !== detail.x || packet[12] !== detail.y || packet[13] !== BLEND2 || packet[14] !== 10800 || packet[15] !== 0) {
    throw RangeError(`${label} v1 fine602 packet`);
  }
  for (let i = 0; i < packet.length; i++) {
    if (!Number.isFinite(packet[i])) throw RangeError(`${label} non-finite packet`);
  }
  return offset | 0;
}
function composeReliefInterests(overview, primary, camera, { radius: radius2 } = {}) {
  if (primary?.pointField) {
    const parent = composeReliefInterests(overview, primary.parentRelief, camera?.parentRelief ?? camera, { radius: radius2 });
    const actor = parent === primary.parentRelief ? primary : createPointRelief(parent, primary.pointField, { radius: radius2 });
    const result2 = camera?.pointField ? composePointReliefCamera(actor, camera, { radius: radius2 }) : actor;
    return withMeshInterestSource(withCameraTraceField(result2, primary, camera, radius2), overview, primary, camera, radius2);
  }
  if (camera?.pointField) {
    const parent = composeReliefInterests(overview, primary, camera.parentRelief, { radius: radius2 });
    if (!primary?.detail) return parent;
    requireDetail(primary.detail, "primary");
    const field = camera.pointField;
    const halfLon = (field.width - 1) * Math.abs(field.step[0]) / 2;
    const halfLat = (field.height - 1) * Math.abs(field.step[1]) / 2;
    const lonDelta = Math.abs(wrap3(field.center[0] - (primary.detail.x * 5 - 175) + 180) - 180);
    const latDelta = Math.abs(field.center[1] - (85 - primary.detail.y * 5));
    if (!(lonDelta > 5 + halfLon + 1e-9 || latDelta > 5 + halfLat + 1e-9)) return parent;
    return createPointRelief(parent, field, { radius: radius2 });
  }
  requireField(primary, "primary");
  const primaryDetail = primary.detail;
  const cameraDetail = camera?.detail;
  if (!primaryDetail || !cameraDetail || primaryDetail.x === cameraDetail.x && primaryDetail.y === cameraDetail.y) {
    return primary;
  }
  requireField(overview, "overview");
  requireField(camera, "camera");
  if (!Number.isFinite(radius2) || radius2 < 1e5) throw RangeError("relief interests radius");
  requireDetail(primaryDetail, "primary");
  requireDetail(cameraDetail, "camera");
  const overviewPacket = overview.gpuPacket(radius2);
  const primaryPacket = primary.gpuPacket(radius2);
  const cameraPacket = camera.gpuPacket(radius2);
  if (!(overviewPacket instanceof Float32Array) || overviewPacket[0] !== 1 || overviewPacket[1] !== 1 || overviewPacket.length !== 16 + overviewPacket[2] * overviewPacket[3] || overviewPacket[4] < -12e3 || overviewPacket[5] > 1e4 || overviewPacket[4] > overviewPacket[5] || overviewPacket[6] < 1 || overviewPacket[6] > 1e4 || overviewPacket.subarray(9, 16).some((value) => value !== 0)) {
    throw RangeError("overview GPU packet");
  }
  for (let i = 0; i < overviewPacket.length; i++) {
    if (!Number.isFinite(overviewPacket[i])) throw RangeError("overview non-finite packet");
  }
  const primaryOffset = requireV1FinePacket(primaryPacket, primaryDetail, "primary");
  const cameraOffset = requireV1FinePacket(cameraPacket, cameraDetail, "camera");
  if (primaryOffset !== cameraOffset || overviewPacket.length !== primaryOffset) {
    throw RangeError("relief interests coarse parent");
  }
  for (const i of [1, 2, 3, 7, 8]) if (primaryPacket[i] !== overviewPacket[i] || cameraPacket[i] !== overviewPacket[i]) throw RangeError("relief interests coarse metadata mismatch");
  for (let i = 16; i < primaryOffset; i++) {
    if (primaryPacket[i] !== cameraPacket[i] || primaryPacket[i] !== overviewPacket[i]) {
      throw RangeError("relief interests coarse mismatch");
    }
  }
  const descriptorOffset = primaryPacket.length;
  const cameraDataOffset = descriptorOffset + 7;
  const packet = new Float32Array(cameraDataOffset + FINE_SIZE2 * FINE_SIZE2);
  packet.set(primaryPacket);
  packet[0] = 2;
  packet[15] = descriptorOffset;
  packet[4] = Math.min(primaryPacket[4], cameraPacket[4]);
  packet[5] = Math.max(primaryPacket[5], cameraPacket[5]);
  packet.set([
    cameraDataOffset,
    FINE_SIZE2,
    cameraDetail.x,
    cameraDetail.y,
    BLEND2,
    10800,
    BLEND2
  ], descriptorOffset);
  packet.set(cameraPacket.subarray(cameraOffset), cameraDataOffset);
  const overviewMin = overviewPacket[4], overviewMax = overviewPacket[5];
  const cameraMin = cameraPacket[4], cameraMax = cameraPacket[5];
  const hDelta = Math.max(Math.abs(cameraMin - overviewMax), Math.abs(cameraMax - overviewMin));
  const radians = Math.PI / 180;
  const maxLat = Math.max(
    Math.abs(90 - cameraDetail.y * 5),
    Math.abs(90 - (cameraDetail.y + 2) * 5)
  );
  const cosine = Math.cos(maxLat * radians);
  const inner = radius2 + packet[4];
  const extra = 1.5 * hDelta / (BLEND2 * radians * inner) * Math.hypot(1 / cosine, 1);
  const bound = Math.fround(Math.max(primaryPacket[6], cameraPacket[6] + extra) * 1.0002);
  if (!(bound >= 1 && bound <= 1e4)) throw RangeError("relief interests trace bound");
  packet[6] = bound;
  const px = primaryDetail.x, py = primaryDetail.y;
  function sampleHeight(lat, lon) {
    const east = wrap3(lon + 180 - px * 5);
    const south = 90 - py * 5 - lat;
    const lonOutside = east <= 10 ? 0 : Math.min(east - 10, 360 - east);
    const latOutside = Math.max(-south, south - 10, 0);
    const mask = smooth3(Math.hypot(lonOutside, latOutside) / BLEND2);
    const primaryHeight = primary.sampleHeight(lat, lon);
    if (!mask) return primaryHeight;
    return primaryHeight + (camera.sampleHeight(lat, lon) - overview.sampleHeight(lat, lon)) * mask;
  }
  const result = Object.freeze({
    ...primary,
    snapshotMeshSource() {
      if ([overview, primary, camera].some((source) => typeof source.snapshotMeshSource !== "function")) {
        throw TypeError("Relief interests mesh source fields");
      }
      return {
        kind: "interests",
        overview: overview.snapshotMeshSource(),
        primary: primary.snapshotMeshSource(),
        camera: camera.snapshotMeshSource(),
        radius: radius2
      };
    },
    cameraDetail: Object.freeze({ ...cameraDetail }),
    sampleHeight,
    gpuPacket(bodyRadius) {
      if (bodyRadius !== radius2) throw RangeError("relief interests radius changed");
      return packet.slice();
    }
  });
  return withCameraTraceField(result, primary, camera, radius2);
}

// engine/terrain/relief-mesh-source.mjs
var LIMIT = 64 * 1024 * 1024;
function radiusOk(radius2) {
  if (typeof radius2 !== "number" || !Number.isFinite(radius2) || radius2 < 1e5) throw RangeError("Mesh relief source radius");
}
function record(value, fields) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw TypeError("Mesh relief plain snapshot record");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== fields.length || fields.some((key2) => !descriptors[key2] || !Object.hasOwn(descriptors[key2], "value"))) throw TypeError("Mesh relief snapshot schema/data properties");
  return Object.fromEntries(fields.map((key2) => [key2, descriptors[key2].value]));
}
function copyTree(root, radius2) {
  let nodes = 0, payload = 0;
  const path = /* @__PURE__ */ new Set();
  function budget(bytes2) {
    payload += bytes2;
    if (payload >= LIMIT) throw RangeError("Mesh relief snapshot payload budget");
  }
  function bytes(value) {
    if (!(value instanceof Uint8Array) || !(value.buffer instanceof ArrayBuffer)) throw TypeError("Mesh relief snapshot bytes/shared storage");
    budget(value.byteLength);
    return Uint8Array.from(value);
  }
  function visit(value, depth = 0) {
    if (depth > 16 || ++nodes > 128 || path.has(value)) throw RangeError("Mesh relief snapshot depth/tree budget");
    budget(256);
    const kindDescriptor = value && Object.getOwnPropertyDescriptor(value, "kind");
    if (!kindDescriptor || !Object.hasOwn(kindDescriptor, "value")) throw TypeError("Mesh relief snapshot kind");
    const kind = kindDescriptor.value;
    const fields = {
      global: ["kind", "bytes"],
      fine: ["kind", "base", "tiles", "x", "y", "radius"],
      interests: ["kind", "overview", "primary", "camera", "radius"],
      point: ["kind", "parent", "field", "radius"],
      "point-camera": ["kind", "parent", "actor", "camera", "moatCells", "radius"],
      "point-field": ["kind", "bytes", "metadata", "blendCells"]
    }[kind];
    if (!fields) throw TypeError("Mesh relief snapshot kind");
    const input = record(value, fields), out = { ...input };
    if ("radius" in input && input.radius !== radius2) throw RangeError("Mesh relief snapshot radius identity");
    path.add(value);
    if (kind === "global" || kind === "point-field") out.bytes = bytes(input.bytes);
    if (kind === "fine") {
      if (!Array.isArray(input.tiles) || input.tiles.length !== 4) throw TypeError("Mesh relief snapshot tile count");
      const tiles = Object.getOwnPropertyDescriptors(input.tiles);
      out.tiles = [0, 1, 2, 3].map((i) => {
        if (!tiles[i] || !Object.hasOwn(tiles[i], "value")) throw TypeError("Mesh relief snapshot tile data");
        return bytes(tiles[i].value);
      });
      out.base = visit(input.base, depth + 1);
    }
    if (kind === "point-field") {
      const metadata = record(input.metadata, ["width", "height", "grid", "dataType", "horizontalCrs", "verticalCrs", "units", "origin", "step"]);
      for (const key2 of ["origin", "step"]) {
        const array = metadata[key2];
        if (!Array.isArray(array) || array.length !== 2) throw TypeError("Mesh relief snapshot point coordinates");
        const parts = Object.getOwnPropertyDescriptors(array);
        if (![0, 1].every((i) => parts[i] && Object.hasOwn(parts[i], "value") && typeof parts[i].value === "number" && Number.isFinite(parts[i].value))) throw TypeError("Mesh relief snapshot point coordinate data");
        metadata[key2] = [parts[0].value, parts[1].value];
      }
      out.metadata = metadata;
    }
    for (const key2 of kind === "interests" ? ["overview", "primary", "camera"] : kind === "point" ? ["parent", "field"] : kind === "point-camera" ? ["parent", "actor", "camera"] : []) out[key2] = visit(input[key2], depth + 1);
    path.delete(value);
    return out;
  }
  return visit(root);
}
function restore(tree, radius2) {
  switch (tree.kind) {
    case "global":
      return decodeGlobalRelief(tree.bytes);
    case "fine":
      return createFineRelief(restore(tree.base, radius2), tree.tiles, { x: tree.x, y: tree.y, radius: radius2 });
    case "interests":
      return composeReliefInterests(restore(tree.overview, radius2), restore(tree.primary, radius2), restore(tree.camera, radius2), { radius: radius2 });
    case "point-field":
      return createPointHeightField(tree.bytes, tree.metadata, { blendCells: tree.blendCells });
    case "point":
      return createPointRelief(restore(tree.parent, radius2), restore(tree.field, radius2), { radius: radius2 });
    case "point-camera": {
      const parent = restore(tree.parent, radius2);
      return composePointReliefCamera(
        createPointRelief(parent, restore(tree.actor, radius2), { radius: radius2 }),
        createPointRelief(parent, restore(tree.camera, radius2), { radius: radius2 }),
        { radius: radius2, moatCells: tree.moatCells }
      );
    }
    default:
      throw TypeError("Mesh relief snapshot kind");
  }
}
function restoreMeshReliefSource(snapshot, { radius: radius2 } = {}) {
  const input = record(snapshot, ["schema", "kind", "radius", "source"]);
  if (radius2 === void 0) radius2 = input.radius;
  radiusOk(radius2);
  if (input.schema !== 1 || input.kind !== "air-mesh-relief" || input.radius !== radius2) throw RangeError("Mesh relief snapshot identity/radius");
  const result = restore(copyTree(input.source, radius2), radius2);
  if (result.coverage !== "global" || result.verticalCrs !== 3855 || typeof result.gpuPacket !== "function") {
    throw TypeError("Mesh relief snapshot root field");
  }
  return result;
}

// engine/geometry/cube-sphere.mjs
var CUBE_FACES = Object.freeze(["px", "nx", "py", "ny", "pz", "nz"]);
function cubePoint(face, u, v) {
  switch (face) {
    case "px":
      return [1, v, -u];
    case "nx":
      return [-1, v, u];
    case "py":
      return [u, 1, -v];
    case "ny":
      return [u, -1, v];
    case "pz":
      return [u, v, 1];
    case "nz":
      return [-u, v, -1];
    default:
      throw RangeError("Cube sphere face");
  }
}

// engine/terrain/planet-mesh-cover-plan.mjs
function property(record2, key2) {
  const descriptor = record2 && Object.getOwnPropertyDescriptor(record2, key2);
  if (!descriptor || !Object.hasOwn(descriptor, "value")) throw TypeError("Cover plan data property: " + key2);
  return descriptor.value;
}
var key = (cell) => `${cell.face}/${cell.level}/${cell.x}/${cell.y}`;
var order = (a, b) => CUBE_FACES.indexOf(a.face) - CUBE_FACES.indexOf(b.face) || a.level - b.level || a.y - b.y || a.x - b.x;
function neighbors(cells) {
  const lines = /* @__PURE__ */ new Map();
  for (const cell of cells) {
    const size = 2 ** cell.level;
    const u0 = 2 * cell.x / size - 1, u1 = 2 * (cell.x + 1) / size - 1;
    const v0 = 2 * cell.y / size - 1, v1 = 2 * (cell.y + 1) / size - 1;
    for (const [side, a, b] of [
      ["minU", [u0, v0], [u0, v1]],
      ["maxU", [u1, v0], [u1, v1]],
      ["minV", [u0, v0], [u1, v0]],
      ["maxV", [u0, v1], [u1, v1]]
    ]) {
      const p = cubePoint(cell.face, ...a), q = cubePoint(cell.face, ...b);
      const axis = p.findIndex((value, i) => value !== q[i]);
      const fixed = p.filter((_, i) => i !== axis).map((value) => value === 0 ? 0 : value);
      const line = `${axis}/${fixed[0]}/${fixed[1]}`;
      if (!lines.has(line)) lines.set(line, []);
      lines.get(line).push({ cell, side, lo: Math.min(p[axis], q[axis]), hi: Math.max(p[axis], q[axis]) });
    }
  }
  const pairs = [];
  for (const edges of lines.values()) {
    edges.sort((a, b) => a.lo - b.lo || a.hi - b.hi);
    for (let i = 0; i < edges.length; i++) {
      for (let j = i + 1; j < edges.length && edges[j].lo < edges[i].hi; j++) {
        if (edges[i].cell !== edges[j].cell) pairs.push([edges[i], edges[j]]);
      }
    }
  }
  return pairs;
}
function createPlanetMeshCoverPlan({ generation: generation2, refine = [], maxLeaves = 128, maxLevel = 30 } = {}) {
  if (typeof generation2 !== "string" || !generation2.trim() || generation2.length > 1024 || /[\x00-\x1f]/.test(generation2)) {
    throw TypeError("Cover plan generation string required");
  }
  if (!Number.isInteger(maxLeaves) || maxLeaves < 6 || maxLeaves > 4096) throw RangeError("Cover plan leaf budget");
  if (!Number.isInteger(maxLevel) || maxLevel < 0 || maxLevel > 30) throw RangeError("Cover plan maxLevel");
  if (!Array.isArray(refine) || refine.length > 4096) throw RangeError("Cover plan refine budget");
  const requests = Array.from(refine, (address) => {
    if (!address || ![Object.prototype, null].includes(Object.getPrototypeOf(address))) {
      throw TypeError("Cover plan plain address required");
    }
    const face = property(address, "face"), level = property(address, "level");
    const x = property(address, "x"), y = property(address, "y");
    if (!CUBE_FACES.includes(face) || !Number.isInteger(level) || level < 0 || level > maxLevel || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= 2 ** level || y >= 2 ** level) {
      throw RangeError("Cover plan refine address");
    }
    return { face, level, x, y };
  }).sort(order);
  const leaves = new Map(CUBE_FACES.map((face) => {
    const cell = { face, level: 0, x: 0, y: 0 };
    return [key(cell), cell];
  }));
  function split(cell) {
    if (cell.level >= maxLevel) throw RangeError("Cover plan maxLevel split budget");
    if (leaves.size + 3 > maxLeaves) throw RangeError("Cover plan leaf budget exceeded");
    leaves.delete(key(cell));
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      const child = { face: cell.face, level: cell.level + 1, x: cell.x * 2 + x, y: cell.y * 2 + y };
      leaves.set(key(child), child);
    }
  }
  for (const request of requests) {
    for (let level = 0; level < request.level; level++) {
      const scale = 2 ** (request.level - level);
      const ancestor = { face: request.face, level, x: Math.floor(request.x / scale), y: Math.floor(request.y / scale) };
      const leaf = leaves.get(key(ancestor));
      if (leaf) split(leaf);
    }
  }
  let pairs;
  for (; ; ) {
    pairs = neighbors(leaves.values());
    const coarse = /* @__PURE__ */ new Set();
    for (const [a, b] of pairs) {
      if (a.cell.level + 1 < b.cell.level) coarse.add(a.cell);
      if (b.cell.level + 1 < a.cell.level) coarse.add(b.cell);
    }
    if (!coarse.size) break;
    for (const cell of [...coarse].sort(order)) split(cell);
  }
  const masks = new Map([...leaves.values()].map((cell) => [cell, { minU: false, maxU: false, minV: false, maxV: false }]));
  for (const [a, b] of pairs) {
    if (a.cell.level < b.cell.level) masks.get(a.cell)[a.side] = true;
    if (b.cell.level < a.cell.level) masks.get(b.cell)[b.side] = true;
  }
  const cells = [...leaves.values()].sort(order).map((cell) => Object.freeze({
    ...cell,
    edgeRefinement: Object.freeze(masks.get(cell))
  }));
  return Object.freeze({ generation: generation2, cells: Object.freeze(cells) });
}

// engine/terrain/planet-surface-mesh.mjs
var DEG = 180 / Math.PI;
function data(record2, key2) {
  const property2 = record2 && typeof record2 === "object" && Object.getOwnPropertyDescriptor(record2, key2);
  if (!property2 || !Object.hasOwn(property2, "value")) throw TypeError("Planet mesh data property required: " + key2);
  return property2.value;
}
function createPlanetSurfaceCellMesh({ cell, radius: radius2, relief: relief2, generation: generation2, cells = 16, edgeRefinement = {}, bodySplit = false } = {}) {
  const face = data(cell, "face"), level = data(cell, "level"), x = data(cell, "x"), y = data(cell, "y");
  if (!CUBE_FACES.includes(face) || !Number.isInteger(level) || level < 0 || level > 30) throw RangeError("Planet mesh cell face/level");
  const grid = 2 ** level;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= grid || y >= grid) throw RangeError("Planet mesh cell address");
  if (typeof radius2 !== "number" || !Number.isFinite(radius2) || radius2 <= 0) throw RangeError("Planet mesh radius");
  if (!Number.isInteger(cells) || cells < 2 || cells > 256 || (cells & cells - 1) !== 0) throw RangeError("Planet mesh cell allocation budget");
  if (typeof bodySplit !== "boolean") throw TypeError("Planet mesh bodySplit flag");
  if (!edgeRefinement || typeof edgeRefinement !== "object" || Array.isArray(edgeRefinement)) throw TypeError("Planet mesh edge refinement");
  const edges = {};
  for (const side of ["minU", "maxU", "minV", "maxV"]) {
    const descriptor = Object.getOwnPropertyDescriptor(edgeRefinement, side);
    if (descriptor && (!Object.hasOwn(descriptor, "value") || typeof descriptor.value !== "boolean")) {
      throw TypeError("Planet mesh edge refinement boolean data required");
    }
    edges[side] = descriptor?.value ?? false;
  }
  const stitched = Object.values(edges).some(Boolean);
  if (stitched && cells > 128) throw RangeError("Planet mesh stitched cell allocation budget");
  if (typeof generation2 !== "string" || !generation2.trim() || generation2.length > 1024 || /[\x00-\x1f]/.test(generation2)) {
    throw TypeError("Planet mesh generation string required");
  }
  if (data(relief2, "verticalCrs") !== 3855) throw TypeError("Planet mesh relief must be EPSG:3855");
  const sampleHeight = data(relief2, "sampleHeight");
  if (typeof sampleHeight !== "function") throw TypeError("Planet mesh sampleHeight callback required");
  const count = cells + 1, capacity = count * count + (stitched ? 8 * cells : 0);
  let vertexCount = count * count;
  const heights = new Float64Array(capacity), source = new Float64Array(capacity * 3);
  const positions = new Float32Array(capacity * 3);
  const bodyHigh = bodySplit ? new Float32Array(capacity * 3) : null;
  const bodyLow = bodySplit ? new Float32Array(capacity * 3) : null;
  const denominator = grid * cells, firstX = x * cells, firstY = y * cells;
  function writeVertex(vertex, i, j) {
    const u = 2 * ((firstX + i) / denominator) - 1, v = 2 * ((firstY + j) / denominator) - 1;
    const direction = cubePoint(face, u, v);
    for (let k = 0; k < 3; k++) if (direction[k] === 0) direction[k] = 0;
    const length = Math.hypot(...direction);
    for (let k = 0; k < 3; k++) direction[k] /= length;
    const horizontal = Math.hypot(direction[0], direction[2]);
    const lat = horizontal < 1e-15 ? direction[1] >= 0 ? 90 : -90 : Math.asin(Math.max(-1, Math.min(1, direction[1]))) * DEG;
    const rawLon = horizontal < 1e-15 ? 0 : Math.atan2(direction[0], direction[2]) * DEG;
    const lon = (rawLon % 360 + 540) % 360 - 180;
    const height = sampleHeight.call(relief2, lat === 0 ? 0 : lat, lon === 0 ? 0 : lon);
    if (height && typeof height.then === "function") {
      Promise.resolve(height).catch(() => {
      });
      throw TypeError("Planet mesh relief sampling must be synchronous");
    }
    if (typeof height !== "number" || !Number.isFinite(height)) throw TypeError("Planet mesh finite radial height required");
    const radial = radius2 + height;
    if (!Number.isFinite(radial) || radial <= 0) throw RangeError("Planet mesh radial domain");
    heights[vertex] = height;
    for (let k = 0; k < 3; k++) source[vertex * 3 + k] = direction[k] * radial;
  }
  for (let j = 0; j < count; j++) for (let i = 0; i < count; i++) writeVertex(j * count + i, i, j);
  const extra = /* @__PURE__ */ new Map(), topology = stitched ? [] : new Uint32Array(cells * cells * 6);
  let indexWrite = 0;
  function triangle(a, b, c) {
    if (stitched) topology.push(a, b, c);
    else {
      topology[indexWrite++] = a;
      topology[indexWrite++] = b;
      topology[indexWrite++] = c;
    }
  }
  function vertexAt(i, j) {
    if (Number.isInteger(i) && Number.isInteger(j)) return j * count + i;
    const key2 = i * 2 + ":" + j * 2;
    if (extra.has(key2)) return extra.get(key2);
    const index = vertexCount++;
    if (index >= capacity) throw RangeError("Planet mesh stitched vertex budget");
    writeVertex(index, i, j);
    extra.set(key2, index);
    return index;
  }
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    const a = j * count + i, b = a + 1, c = a + count, d = c + 1;
    const minU = i === 0 && edges.minU, maxU = i === cells - 1 && edges.maxU;
    const minV = j === 0 && edges.minV, maxV = j === cells - 1 && edges.maxV;
    if (!minU && !maxU && !minV && !maxV) {
      triangle(a, b, c);
      triangle(b, d, c);
      continue;
    }
    const boundary = [a];
    if (minV) boundary.push(vertexAt(i + 0.5, j));
    boundary.push(b);
    if (maxU) boundary.push(vertexAt(i + 1, j + 0.5));
    boundary.push(d);
    if (maxV) boundary.push(vertexAt(i + 0.5, j + 1));
    boundary.push(c);
    if (minU) boundary.push(vertexAt(i, j + 0.5));
    const center = vertexAt(i + 0.5, j + 0.5);
    for (let k = 0; k < boundary.length; k++) triangle(center, boundary[k], boundary[(k + 1) % boundary.length]);
  }
  const indices = stitched ? Uint32Array.from(topology) : topology;
  const middle = (cells / 2 * count + cells / 2) * 3;
  const anchor = Object.freeze({ x: source[middle], y: source[middle + 1], z: source[middle + 2] });
  const origin = [anchor.x, anchor.y, anchor.z], minimum = [Infinity, Infinity, Infinity], maximum = [-Infinity, -Infinity, -Infinity];
  let maxPackingErrorMeters = 0, maxBodySplitErrorMeters = 0;
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    let squaredError = 0, splitError = 0;
    for (let k = 0; k < 3; k++) {
      if (bodySplit) {
        const value = source[vertex * 3 + k], high = Math.fround(value), low = Math.fround(value - high);
        if (!Number.isFinite(high) || !Number.isFinite(low)) throw RangeError("Planet mesh body split overflow");
        bodyHigh[vertex * 3 + k] = high;
        bodyLow[vertex * 3 + k] = low;
        splitError += (value - (high + low)) ** 2;
      }
      const local = source[vertex * 3 + k] - origin[k];
      const packed = Math.fround(local);
      if (!Number.isFinite(local) || !Number.isFinite(packed)) throw RangeError("Planet mesh local f32 packing overflow");
      positions[vertex * 3 + k] = packed;
      minimum[k] = Math.min(minimum[k], local, packed);
      maximum[k] = Math.max(maximum[k], local, packed);
      squaredError += (local - packed) ** 2;
    }
    maxPackingErrorMeters = Math.max(maxPackingErrorMeters, Math.sqrt(squaredError));
    maxBodySplitErrorMeters = Math.max(maxBodySplitErrorMeters, Math.sqrt(splitError));
  }
  if (!Number.isFinite(maxPackingErrorMeters)) throw RangeError("Planet mesh packing error overflow");
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (!(area > 0) || !Number.isFinite(area)) throw RangeError("Planet mesh degenerate packed triangle");
  }
  return Object.freeze({
    cell: Object.freeze({ face, level, x, y }),
    generation: generation2,
    radius: radius2,
    cells,
    anchor,
    edgeRefinement: Object.freeze(edges),
    positions: stitched ? positions.slice(0, vertexCount * 3) : positions,
    indices,
    heights: stitched ? heights.slice(0, vertexCount) : heights,
    maxPackingErrorMeters,
    ...bodySplit ? {
      bodyHigh: stitched ? bodyHigh.slice(0, vertexCount * 3) : bodyHigh,
      bodyLow: stitched ? bodyLow.slice(0, vertexCount * 3) : bodyLow,
      maxBodySplitErrorMeters
    } : {},
    bounds: Object.freeze({
      min: Object.freeze({ x: minimum[0], y: minimum[1], z: minimum[2] }),
      max: Object.freeze({ x: maximum[0], y: maximum[1], z: maximum[2] })
    })
  });
}

// engine/terrain/planet-mesh-cover.mjs
function createPlanetMeshCover({
  generation: generation2,
  refine = [],
  maxLeaves = 128,
  maxLevel = 30,
  radius: radius2,
  relief: relief2,
  cells = 16,
  maxPayloadBytes = 64 * 1024 * 1024
} = {}) {
  if (!Number.isInteger(cells) || cells < 2 || cells > 128 || (cells & cells - 1) !== 0) {
    throw RangeError("Planet cover cells budget");
  }
  if (typeof radius2 !== "number" || !Number.isFinite(radius2) || radius2 <= 0) throw RangeError("Planet cover radius");
  if (!Number.isSafeInteger(maxPayloadBytes) || maxPayloadBytes < 1 || maxPayloadBytes > 512 * 1024 * 1024) {
    throw RangeError("Planet cover payload budget");
  }
  const crs = relief2 && Object.getOwnPropertyDescriptor(relief2, "verticalCrs");
  const sampler = relief2 && Object.getOwnPropertyDescriptor(relief2, "sampleHeight");
  if (!crs || crs.value !== 3855 || !sampler || typeof sampler.value !== "function") {
    throw TypeError("Planet cover radial source data properties required");
  }
  const sampleHeight = sampler.value;
  const stable = Object.freeze({ verticalCrs: 3855, sampleHeight(lat, lon) {
    return sampleHeight.call(relief2, lat, lon);
  } });
  const plan = createPlanetMeshCoverPlan({ generation: generation2, refine, maxLeaves, maxLevel });
  let upperPayloadBytes = 0;
  for (const cell of plan.cells) {
    const stitched = Object.values(cell.edgeRefinement).some(Boolean);
    const vertices = (cells + 1) ** 2 + (stitched ? 8 * cells : 0);
    const indices = 6 * cells ** 2 + (stitched ? 48 * cells : 0);
    upperPayloadBytes += vertices * 44 + indices * 4;
  }
  if (upperPayloadBytes > maxPayloadBytes) throw RangeError("Planet cover payload budget exceeded");
  const meshes = plan.cells.map((cell) => createPlanetSurfaceCellMesh({
    cell,
    edgeRefinement: cell.edgeRefinement,
    radius: radius2,
    relief: stable,
    generation: generation2,
    cells,
    bodySplit: true
  }));
  const payloadBytes = meshes.reduce((sum, mesh) => sum + mesh.positions.byteLength + mesh.indices.byteLength + mesh.heights.byteLength + mesh.bodyHigh.byteLength + mesh.bodyLow.byteLength, 0);
  if (payloadBytes > upperPayloadBytes) throw Error("Planet cover internal payload bound");
  return Object.freeze({ generation: generation2, radius: radius2, plan, meshes: Object.freeze(meshes), payloadBytes, upperPayloadBytes });
}

// engine/geometry/triangle-bvh.mjs
var MAX_TRIANGLE_BVH_TRIS = 131072;
var BOUNDS_PAD = 1e-4;
var MAX_F32_INDEX = 1 << 24;
var ownedTopology = /* @__PURE__ */ new WeakMap();
function requireIndices(indices) {
  if (!(indices instanceof Uint16Array) && !(indices instanceof Uint32Array)) {
    throw new TypeError("indices must be Uint16Array or Uint32Array");
  }
  if (indices.length === 0 || indices.length % 3 !== 0) {
    throw new RangeError("indices must contain complete triangles");
  }
  const triCount = indices.length / 3;
  if (triCount > MAX_TRIANGLE_BVH_TRIS) {
    throw new RangeError(`triangle count ${triCount} exceeds max ${MAX_TRIANGLE_BVH_TRIS}`);
  }
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i];
    if (!Number.isInteger(idx) || idx < 0) {
      throw new RangeError("indices contain invalid values");
    }
  }
  return triCount;
}
function cmpAxis(centers, axis, a, b) {
  const av = centers[a * 3 + axis];
  const bv = centers[b * 3 + axis];
  return av < bv ? -1 : av > bv ? 1 : 0;
}
function selectNth(order2, begin, end, nth, centers, axis) {
  let left = begin;
  let right = end - 1;
  while (left < right) {
    let i = left;
    let j = right;
    const pivot = order2[left + right >> 1];
    while (i <= j) {
      while (cmpAxis(centers, axis, order2[i], pivot) < 0) i++;
      while (cmpAxis(centers, axis, order2[j], pivot) > 0) j--;
      if (i <= j) {
        const tmp = order2[i];
        order2[i] = order2[j];
        order2[j] = tmp;
        i++;
        j--;
      }
    }
    if (nth <= j) right = j;
    else if (nth >= i) left = i;
    else return;
  }
}
function createTriangleBvh(positions, indices) {
  if (!(positions instanceof Float32Array)) {
    throw new TypeError("positions must be Float32Array");
  }
  if (positions.length === 0 || positions.length % 3 !== 0) {
    throw new RangeError("positions length must be a non-empty multiple of 3");
  }
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) throw new RangeError("positions contains non-finite values");
  }
  const triCount = requireIndices(indices);
  const vertexCount = positions.length / 3;
  const indexSnapshot = indices instanceof Uint32Array ? new Uint32Array(indices) : Uint32Array.from(indices);
  let maxIndex = 0;
  for (let i = 0; i < indexSnapshot.length; i++) {
    const idx = indexSnapshot[i];
    if (idx >= vertexCount) {
      throw new RangeError(`index ${idx} out of range for ${vertexCount} vertices`);
    }
    if (idx > maxIndex) maxIndex = idx;
  }
  const posSnapshot = new Float32Array(positions);
  const centers = new Float32Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = indexSnapshot[t * 3];
    const i1 = indexSnapshot[t * 3 + 1];
    const i2 = indexSnapshot[t * 3 + 2];
    centers[t * 3] = (posSnapshot[i0 * 3] + posSnapshot[i1 * 3] + posSnapshot[i2 * 3]) / 3;
    centers[t * 3 + 1] = (posSnapshot[i0 * 3 + 1] + posSnapshot[i1 * 3 + 1] + posSnapshot[i2 * 3 + 1]) / 3;
    centers[t * 3 + 2] = (posSnapshot[i0 * 3 + 2] + posSnapshot[i1 * 3 + 2] + posSnapshot[i2 * 3 + 2]) / 3;
  }
  const order2 = new Uint32Array(triCount);
  for (let i = 0; i < triCount; i++) order2[i] = i;
  const nodes = [];
  function build(begin, end) {
    const index = nodes.length;
    nodes.push({ escape: 0, triangle: -1 });
    const count = end - begin;
    if (count === 1) {
      nodes[index].triangle = order2[begin];
    } else {
      const extent = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = begin; i < end; i++) {
          const v = centers[order2[i] * 3 + k];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        extent[k] = hi - lo;
      }
      let axis = 0;
      if (extent[1] >= extent[axis]) axis = 1;
      if (extent[2] >= extent[axis]) axis = 2;
      const mid = begin + (end - begin >> 1);
      selectNth(order2, begin, end, mid, centers, axis);
      build(begin, mid);
      build(mid, end);
    }
    nodes[index].escape = nodes.length;
  }
  build(0, triCount);
  if (nodes.length >= MAX_F32_INDEX) {
    throw new RangeError("BVH integer encoding exceeds f32 precision");
  }
  if (triCount >= MAX_F32_INDEX) {
    throw new RangeError("triangle index encoding exceeds f32 precision");
  }
  const nodeCount = nodes.length;
  const triangleOffset = nodeCount * 8;
  const dataLen = triangleOffset + triCount * 16;
  const data2 = new Float32Array(dataLen);
  const transformed = new Float32Array(positions.length);
  let aliasedLeafBounds = null;
  const triangleLeafOff = new Int32Array(triCount);
  const internalOff = new Int32Array(triCount - 1);
  let internalCount = 0;
  const rightOff = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    const escape = nodes[i].escape;
    const tri = nodes[i].triangle;
    data2[i * 8 + 3] = escape;
    data2[i * 8 + 7] = tri;
    if (tri < 0) {
      internalOff[internalCount++] = i * 8;
      rightOff[i] = nodes[i + 1].escape * 8;
    } else {
      triangleLeafOff[tri] = i * 8;
    }
  }
  const packet = {
    nodeCount,
    triangleOffset,
    triCount,
    data: data2,
    refit(nextPositions, uvs, modelMatrix) {
      if (!(nextPositions instanceof Float32Array)) {
        throw new TypeError("positions must be Float32Array");
      }
      if (!(uvs instanceof Float32Array)) {
        throw new TypeError("uvs must be Float32Array");
      }
      if (nextPositions.length < (maxIndex + 1) * 3 || nextPositions.length % 3 !== 0) {
        throw new RangeError("refit positions length invalid");
      }
      if (uvs.length < (maxIndex + 1) * 2 || uvs.length % 2 !== 0) {
        throw new RangeError("refit uvs length invalid");
      }
      const model = modelMatrix instanceof Float32Array ? modelMatrix : Float32Array.from(modelMatrix);
      if (model.length !== 16) throw new RangeError("modelMatrix must have 16 elements");
      for (let i = 0; i < 16; i++) {
        if (!Number.isFinite(model[i])) throw new RangeError("modelMatrix contains non-finite values");
      }
      if (nextPositions.length !== transformed.length) throw new RangeError("refit topology vertex count changed");
      const m0 = model[0], m1 = model[1], m2 = model[2];
      const m4 = model[4], m5 = model[5], m6 = model[6];
      const m8 = model[8], m9 = model[9], m10 = model[10];
      const m12 = model[12], m13 = model[13], m14 = model[14];
      for (let i = 0; i < nextPositions.length; i += 3) {
        const px = nextPositions[i], py = nextPositions[i + 1], pz = nextPositions[i + 2];
        if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
          throw new RangeError("positions contains non-finite values");
        }
        transformed[i] = m12 + m0 * px + m4 * py + m8 * pz;
        transformed[i + 1] = m13 + m1 * px + m5 * py + m9 * pz;
        transformed[i + 2] = m14 + m2 * px + m6 * py + m10 * pz;
        if (!Number.isFinite(transformed[i]) || !Number.isFinite(transformed[i + 1]) || !Number.isFinite(transformed[i + 2])) {
          throw new RangeError("transformed positions overflow f32");
        }
      }
      for (let i = 0; i < uvs.length; i++) {
        if (!Number.isFinite(uvs[i])) throw new RangeError("uvs contains non-finite values");
      }
      const boundsOutput = uvs.buffer === data2.buffer ? aliasedLeafBounds ??= new Float32Array(nodeCount * 8) : data2;
      const base = triangleOffset;
      for (let t = 0; t < triCount; t++) {
        const o = base + t * 16;
        const i0 = indexSnapshot[t * 3];
        const i1 = indexSnapshot[t * 3 + 1];
        const i2 = indexSnapshot[t * 3 + 2];
        const p0 = i0 * 3;
        const p1 = i1 * 3;
        const p2 = i2 * 3;
        const x0 = transformed[p0], y0 = transformed[p0 + 1], z0 = transformed[p0 + 2];
        const x1 = transformed[p1], y1 = transformed[p1 + 1], z1 = transformed[p1 + 2];
        const x2 = transformed[p2], y2 = transformed[p2 + 1], z2 = transformed[p2 + 2];
        data2[o] = x0;
        data2[o + 1] = y0;
        data2[o + 2] = z0;
        data2[o + 3] = x1;
        data2[o + 4] = y1;
        data2[o + 5] = z1;
        data2[o + 6] = x2;
        data2[o + 7] = y2;
        data2[o + 8] = z2;
        const u0 = i0 * 2;
        const u1 = i1 * 2;
        const u2 = i2 * 2;
        data2[o + 9] = uvs[u0];
        data2[o + 10] = uvs[u0 + 1];
        data2[o + 11] = uvs[u1];
        data2[o + 12] = uvs[u1 + 1];
        data2[o + 13] = uvs[u2];
        data2[o + 14] = uvs[u2 + 1];
        let minx = x0 < x1 ? x0 : x1;
        if (x2 < minx) minx = x2;
        let maxx = x0 > x1 ? x0 : x1;
        if (x2 > maxx) maxx = x2;
        let miny = y0 < y1 ? y0 : y1;
        if (y2 < miny) miny = y2;
        let maxy = y0 > y1 ? y0 : y1;
        if (y2 > maxy) maxy = y2;
        let minz = z0 < z1 ? z0 : z1;
        if (z2 < minz) minz = z2;
        let maxz = z0 > z1 ? z0 : z1;
        if (z2 > maxz) maxz = z2;
        const lb = triangleLeafOff[t];
        boundsOutput[lb] = minx - BOUNDS_PAD;
        boundsOutput[lb + 1] = miny - BOUNDS_PAD;
        boundsOutput[lb + 2] = minz - BOUNDS_PAD;
        boundsOutput[lb + 4] = maxx + BOUNDS_PAD;
        boundsOutput[lb + 5] = maxy + BOUNDS_PAD;
        boundsOutput[lb + 6] = maxz + BOUNDS_PAD;
      }
      if (boundsOutput !== data2) {
        for (let t = 0; t < triCount; t++) {
          const b = triangleLeafOff[t];
          data2[b] = boundsOutput[b];
          data2[b + 1] = boundsOutput[b + 1];
          data2[b + 2] = boundsOutput[b + 2];
          data2[b + 4] = boundsOutput[b + 4];
          data2[b + 5] = boundsOutput[b + 5];
          data2[b + 6] = boundsOutput[b + 6];
        }
      }
      for (let k = internalCount - 1; k >= 0; k--) {
        const b = internalOff[k];
        const left = b + 8;
        const right = rightOff[b >> 3];
        const lx = data2[left], rx = data2[right];
        data2[b] = lx < rx ? lx : rx;
        const ly = data2[left + 1], ry = data2[right + 1];
        data2[b + 1] = ly < ry ? ly : ry;
        const lz = data2[left + 2], rz = data2[right + 2];
        data2[b + 2] = lz < rz ? lz : rz;
        const hx = data2[left + 4], hxr = data2[right + 4];
        data2[b + 4] = hx > hxr ? hx : hxr;
        const hy = data2[left + 5], hyr = data2[right + 5];
        data2[b + 5] = hy > hyr ? hy : hyr;
        const hz = data2[left + 6], hzr = data2[right + 6];
        data2[b + 6] = hz > hzr ? hz : hzr;
      }
      return packet;
    }
  };
  const leafTri = Int32Array.from(nodes, (node) => node.triangle);
  ownedTopology.set(packet, { vertexCount, indices: indexSnapshot, leafTri, rightOff });
  return packet;
}

// engine/terrain/planet-mesh-ray-packet.mjs
var IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function createPlanetMeshRayPacket(mesh) {
  if (typeof mesh?.generation !== "string" || !mesh.generation.trim()) {
    throw TypeError("Planet ray mesh generation required");
  }
  const anchor = mesh.anchor;
  if (!anchor || !["x", "y", "z"].every((axis) => typeof anchor[axis] === "number" && Number.isFinite(anchor[axis]))) {
    throw TypeError("Planet ray mesh finite anchor required");
  }
  if (!(mesh.positions instanceof Float32Array) || !(mesh.indices instanceof Uint32Array)) {
    throw TypeError("Planet ray mesh F32 positions/U32 indices required");
  }
  if (mesh.positions.length > 3 * 257 * 257) throw RangeError("Planet ray mesh vertex budget");
  for (const array of [mesh.positions, mesh.indices]) {
    if (!(array.buffer instanceof ArrayBuffer)) throw TypeError("Planet ray mesh shared buffers forbidden");
  }
  const bvh = createTriangleBvh(mesh.positions, mesh.indices);
  const uv = new Float32Array(mesh.positions.length / 3 * 2);
  if (mesh.sourceCoordinates !== void 0) {
    const source = mesh.sourceCoordinates;
    if (!(source instanceof Float64Array) || !(source.buffer instanceof ArrayBuffer) || source.length !== uv.length) {
      throw TypeError("Planet ray mesh source coordinate shape");
    }
    for (let i = 0; i < source.length; i++) {
      uv[i] = source[i];
      if (!Number.isFinite(source[i]) || !Number.isFinite(uv[i])) throw RangeError("Planet ray mesh source coordinate overflow");
    }
  }
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = mesh.indices.subarray(i, i + 3);
    const p = mesh.positions;
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (!(area > 0) || !Number.isFinite(area)) throw RangeError("Planet ray mesh degenerate triangle");
  }
  bvh.refit(mesh.positions, uv, IDENTITY);
  return Object.freeze({
    generation: mesh.generation,
    anchor: Object.freeze({ x: anchor.x, y: anchor.y, z: anchor.z }),
    nodeCount: bvh.nodeCount,
    triangleOffset: bvh.triangleOffset,
    triCount: bvh.triCount,
    data: bvh.data
  });
}

// engine/terrain/planet-mesh-ray-scene.mjs
var IDENTITY2 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
var FLOAT_INDEX_LIMIT = 2 ** 24;
var axes = ["x", "y", "z"];
var roundFloat = new Float32Array(1);
var roundBits = new Uint32Array(roundFloat.buffer);
function vector2(value, name) {
  if (!value || !axes.every((axis) => typeof value[axis] === "number" && Number.isFinite(value[axis]))) {
    throw TypeError("Planet ray scene finite " + name);
  }
}
function generation(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 1024 || /[\x00-\x1f]/.test(value)) {
    throw TypeError("Planet ray scene generation");
  }
}
function outward(value, up) {
  const f = roundFloat, u = roundBits;
  f[0] = value;
  if (!Number.isFinite(f[0])) throw RangeError("Planet ray scene frame bounds overflow");
  if (f[0] === 0) {
    u[0] = up ? 1 : 2147483649;
  } else u[0] += f[0] > 0 === up ? 1 : -1;
  if (!Number.isFinite(f[0])) throw RangeError("Planet ray scene outward bounds overflow");
  return f[0];
}
function createPlanetMeshRayScene(cover, { maxPacketBytes = 64 * 1024 * 1024 } = {}) {
  generation(cover?.generation);
  const sceneGeneration = cover.generation;
  if (typeof cover.radius !== "number" || !Number.isFinite(cover.radius) || cover.radius <= 0) {
    throw RangeError("Planet ray scene radius");
  }
  if (!Number.isSafeInteger(maxPacketBytes) || maxPacketBytes < 1) throw RangeError("Planet ray scene packet budget");
  if (!Array.isArray(cover.meshes) || cover.meshes.length < 1 || cover.meshes.length > 4096) {
    throw RangeError("Planet ray scene chunk budget");
  }
  let totalFloats = 0;
  const meshes = Array.from(cover.meshes, (mesh) => {
    if (mesh?.generation !== sceneGeneration) throw TypeError("Planet ray scene mixed generation");
    vector2(mesh.anchor, "anchor");
    if (!(mesh.positions instanceof Float32Array) || !(mesh.indices instanceof Uint32Array) || !(mesh.positions.buffer instanceof ArrayBuffer) || !(mesh.indices.buffer instanceof ArrayBuffer) || !mesh.positions.length || mesh.positions.length % 3 || mesh.positions.length > 3 * 257 * 257 || !mesh.indices.length || mesh.indices.length % 3) throw TypeError("Planet ray scene mesh shape/storage");
    const triangles = mesh.indices.length / 3;
    if (triangles > MAX_TRIANGLE_BVH_TRIS) throw RangeError("Planet ray scene per-mesh triangle budget");
    totalFloats += (2 * triangles - 1) * 8 + triangles * 16;
    if (totalFloats >= FLOAT_INDEX_LIMIT || totalFloats * 4 > maxPacketBytes) {
      throw RangeError("Planet ray scene packet budget/f32 index limit");
    }
    return mesh;
  });
  const data2 = new Float32Array(totalFloats), chunks = [];
  let offset = 0;
  for (const mesh of meshes) {
    const packet = createPlanetMeshRayPacket(mesh);
    if (!packet.data.every(Number.isFinite)) throw RangeError("Planet ray scene nonfinite BLAS");
    const root = packet.data.slice(0, 8);
    for (let k = 0; k < 3; k++) {
      if (root[k] > root[4 + k]) throw RangeError("Planet ray scene invalid BLAS bounds");
    }
    data2.set(packet.data, offset);
    chunks.push({
      anchor: packet.anchor,
      root,
      nodeCount: packet.nodeCount,
      triangleBase: offset + packet.triangleOffset
    });
    offset += packet.data.length;
  }
  return createFrameOwner(data2, chunks, sceneGeneration, cover.radius);
}
function createFrameOwner(data2, chunks, sceneGeneration, radius2) {
  const proxyIndices = Uint32Array.from({ length: chunks.length * 3 }, (_, i) => i);
  const uv = new Float32Array(chunks.length * 6);
  const positions = new Float32Array(chunks.length * 9);
  let tree = null;
  return Object.freeze({
    generation: sceneGeneration,
    radius: radius2,
    chunkCount: chunks.length,
    data: data2,
    exportPacket() {
      return { generation: sceneGeneration, radius: radius2, data: data2.slice(), chunks: chunks.map((chunk) => ({
        anchor: { ...chunk.anchor },
        nodeCount: chunk.nodeCount,
        triangleBase: chunk.triangleBase
      })) };
    },
    frame(camera, bodyCenter = { x: 0, y: 0, z: 0 }) {
      vector2(camera, "camera");
      vector2(bodyCenter, "body center");
      const cameraBody = axes.map((axis) => camera[axis] - bodyCenter[axis]);
      if (!cameraBody.every(Number.isFinite)) throw RangeError("Planet ray scene camera subtraction overflow");
      const descriptors = new Float32Array(chunks.length * 8);
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i], lo = [], hi = [];
        for (let k = 0; k < 3; k++) {
          const value = Math.fround(chunk.anchor[axes[k]] - cameraBody[k]);
          if (!Number.isFinite(value)) throw RangeError("Planet ray scene offset overflow");
          descriptors[i * 8 + k] = value;
          lo[k] = outward(value + chunk.root[k], false);
          hi[k] = outward(value + chunk.root[4 + k], true);
        }
        descriptors[i * 8 + 3] = chunk.nodeCount;
        descriptors[i * 8 + 4] = chunk.triangleBase;
        positions.set([lo[0], lo[1], lo[2], hi[0], hi[1], lo[2], hi[0], hi[1], hi[2]], i * 9);
      }
      tree ??= createTriangleBvh(positions, proxyIndices);
      tree.refit(positions, uv, IDENTITY2);
      const tlas = tree.data.slice(0, tree.nodeCount * 8);
      if (!tlas.every(Number.isFinite)) throw RangeError("Planet ray scene nonfinite TLAS");
      return Object.freeze({ generation: sceneGeneration, tlas, descriptors, nodeCount: tree.nodeCount });
    }
  });
}

// env/browser/planet-mesh-scene-worker.mjs
var sourceId = 0;
var relief = null;
var radius = 0;
self.addEventListener("message", (event) => {
  const { id, request } = event.data ?? {};
  try {
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(request?.sourceId) || request.sourceId < 1) throw TypeError("Planet scene worker request");
    if (request.source) {
      const next = restoreMeshReliefSource(request.source, { radius: request.radius });
      relief = next;
      radius = request.radius;
      sourceId = request.sourceId;
    }
    if (!relief || sourceId !== request.sourceId || radius !== request.radius) throw Error("Planet scene worker source unavailable");
    const cover = createPlanetMeshCover({
      generation: request.generation,
      radius,
      relief,
      refine: request.refine,
      cells: request.cells,
      maxLeaves: request.maxLeaves,
      maxLevel: 23
    });
    const scene = createPlanetMeshRayScene(cover).exportPacket();
    self.postMessage({ id, scene }, [scene.data.buffer]);
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
});
