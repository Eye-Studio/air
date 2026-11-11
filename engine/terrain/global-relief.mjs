import { GLOBAL_RELIEF_CONTRACT as contract } from './global-relief-contract.mjs';

const magic = contract.SOURCE_MAGIC;
const headerBytes = contract.SOURCE_HEADER_BYTES;
const ownedFields = new WeakMap();

export const isOwnedGlobalRelief = field => ownedFields.has(field);

/** Geographic pixel-area grid. EGM2008 orthometric heights, not GPS ellipsoid altitude. */
export function decodeGlobalRelief(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < headerBytes) throw new RangeError('global relief bytes');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(0, 8)) !== magic || view.getUint32(8, true) !== 1
    || view.getUint32(20, true) !== contract.VERTICAL_CRS || view.getUint32(24, true) !== 0
    || view.getUint32(28, true) !== 0) throw new RangeError('global relief header/datum');
  const width = view.getUint32(12, true), height = view.getUint32(16, true);
  if (width < 2 || width > contract.MAX_WIDTH || height < 2 || height > contract.MAX_HEIGHT || width !== height * 2
    || bytes.byteLength !== headerBytes + width * height * 4) throw new RangeError('global relief dimensions');
  const elevations = new Float32Array(width * height);
  let sourceMinimum = Infinity, sourceMaximum = -Infinity;
  for (let i = 0; i < elevations.length; i++) {
    const value = view.getFloat32(headerBytes + i * 4, true);
    if (!Number.isFinite(value) || value < contract.MIN_HEIGHT_M || value > contract.MAX_HEIGHT_M) throw new RangeError('global relief elevation');
    elevations[i] = value;
    sourceMinimum = Math.min(sourceMinimum, value); sourceMaximum = Math.max(sourceMaximum, value);
  }
  let northPole = 0, southPole = 0;
  for (let x = 0; x < width; x++) {
    northPole += elevations[x] / width;
    southPole += elevations[(height - 1) * width + x] / width;
  }
  function sampleHeight(lat, lon) {
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon)
      || Math.abs(lon) > 1e9) throw new RangeError('global relief latitude/longitude');
    const normalized = ((lon + 180) % 360 + 360) % 360;
    const x = normalized / 360 * width - .5;
    const rawY = (90 - lat) / 180 * height - .5;
    const y = Math.max(0, Math.min(height - 1, rawY));
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const read = (cx, cy) => elevations[cy * width + ((cx % width + width) % width)];
    const row = cy => read(ix, cy) * (1 - fx) + read(ix + 1, cy) * fx;
    // Pixel centers stop half a cell short of each pole. Collapse that cap to
    // one longitude-independent pole value rather than stretching a stripe.
    if (rawY < 0) return northPole + (row(0) - northPole) * (rawY + .5) * 2;
    if (rawY > height - 1) return southPole + (row(height - 1) - southPole) * (height - .5 - rawY) * 2;
    return row(iy) * (1 - fy) + row(Math.min(height - 1, iy + 1)) * fy;
  }
  let packetBounds;
  function preparePacketBounds() {
    if (packetBounds) return packetBounds;
    let minimum = Infinity, maximum = -Infinity, northDerivative = 0, eastDerivative = 0;
    const dAngle = Math.PI / height;
    for (let y = 0; y < height; y++) {
      let rowEast = 0, rowNorth = 0;
      for (let x = 0; x < width; x++) {
        const value = elevations[y * width + x];
        minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
        rowEast = Math.max(rowEast, Math.abs(value - elevations[y * width + (x + 1) % width]));
        if (y + 1 < height) rowNorth = Math.max(rowNorth, Math.abs(value - elevations[(y + 1) * width + x]));
        if (y === 0) northDerivative = Math.max(northDerivative, 2 * Math.abs(value - northPole) / dAngle);
        if (y === height - 1) northDerivative = Math.max(northDerivative, 2 * Math.abs(value - southPole) / dAngle);
      }
      northDerivative = Math.max(northDerivative, rowNorth / dAngle);
      // A row contributes to the intervals on either side of its pixel center.
      // Polar caps fade to one value; their finite limiting east slope is the
      // same conservative ratio as at the nearest pixel-center latitude.
      const edge = Math.max(0.5, Math.min(y - 0.5, height - y - 1.5));
      eastDerivative = Math.max(eastDerivative, rowEast / (dAngle * Math.sin(edge * dAngle)));
    }
    // Decoded elevations are privately owned and immutable. Angular derivatives
    // do not depend on body radius and must not be rescanned for each residency.
    packetBounds = { minimum, maximum, northDerivative, eastDerivative };
    return packetBounds;
  }
  function gpuPacket(radius) {
    if (!Number.isFinite(radius) || radius < contract.MIN_BODY_RADIUS_M) throw new RangeError('global relief body radius');
    const { minimum, maximum, northDerivative, eastDerivative } = preparePacketBounds();
    const innerRadius = radius + minimum;
    if (innerRadius <= radius * 0.5) throw new RangeError('global relief radial domain');
    const lipschitz = Math.sqrt(1 + (northDerivative ** 2 + eastDerivative ** 2) / innerRadius ** 2) * 1.0001;
    const packet = new Float32Array(contract.HEADER_FLOATS + elevations.length);
    packet.set([contract.VERSION, 1, width, height, minimum, maximum, lipschitz, northPole, southPole]);
    packet.set(elevations, contract.HEADER_FLOATS);
    return packet;
  }
  const field = Object.freeze({ width, height, verticalDatum: 'EGM2008', verticalCrs: contract.VERTICAL_CRS,
    coverage: 'global', sampleHeight, gpuPacket });
  ownedFields.set(field, { width, height, elevations, northPole, southPole,
    minimum: Math.min(sourceMinimum, northPole, southPole), maximum: Math.max(sourceMaximum, northPole, southPole) });
  return field;
}

/** Conservative support-texel range; bounded preparation work, not per-ray IO. */
export function globalReliefHeightRange(field, { south, north, west, longitudeSpan, maxSupportCells = 4096 } = {}) {
  const data = ownedFields.get(field);
  if (!data) throw TypeError('Owned decoded global relief required');
  if (![south, north, west, longitudeSpan].every(n => typeof n === 'number' && Number.isFinite(n))
    || south < -90 || north > 90 || south > north || longitudeSpan < 0 || longitudeSpan > 360
    || Math.abs(west) > 1e9 || Math.abs(west + longitudeSpan) > 1e9
    || !Number.isInteger(maxSupportCells) || maxSupportCells < 1 || maxSupportCells > contract.MAX_WIDTH * contract.MAX_HEIGHT) {
    throw RangeError('Invalid geographic height-range domain/budget');
  }
  const { width, height } = data;
  const normalized = ((west + 180) % 360 + 360) % 360;
  const start = normalized / 360 * width - .5, end = start + longitudeSpan / 360 * width;
  const gxGuard = 64 * Number.EPSILON * Math.max(1, width, Math.abs(west) * width / 360,
    Math.abs(west + longitudeSpan) * width / 360);
  const gyGuard = 64 * Number.EPSILON * height * 90;
  const y0 = (90 - north) / 180 * height - .5, y1 = (90 - south) / 180 * height - .5;
  const ix = Math.floor(start - gxGuard), columns = Math.min(width, Math.floor(end + gxGuard) + 2 - ix);
  const top = Math.max(0, Math.min(height - 1, Math.floor(y0 - gyGuard)));
  const bottom = Math.max(0, Math.min(height - 1, Math.floor(y1 + gyGuard) + 1));
  const count = columns * (bottom - top + 1);
  let minimum = Infinity, maximum = -Infinity, scope = 'local-support', supportCells = count;
  if (count > maxSupportCells) {
    minimum = data.minimum; maximum = data.maximum; scope = 'global-fallback'; supportCells = 0;
  } else {
    for (let y = top; y <= bottom; y++) for (let i = 0; i < columns; i++) {
      const x = ((ix + i) % width + width) % width, value = data.elevations[y * width + x];
      minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
    }
    if (y0 < 0) { minimum = Math.min(minimum, data.northPole); maximum = Math.max(maximum, data.northPole); }
    if (y1 > height - 1) { minimum = Math.min(minimum, data.southPole); maximum = Math.max(maximum, data.southPole); }
  }
  const paddingM = 64 * Number.EPSILON * Math.max(1, Math.abs(minimum), Math.abs(maximum));
  return Object.freeze({ minimum: minimum - paddingM, maximum: maximum + paddingM, paddingM, supportCells, scope });
}

export function encodeGlobalRelief(width, height, elevations) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || width > contract.MAX_WIDTH
    || height < 2 || height > contract.MAX_HEIGHT || width !== 2 * height || elevations?.length !== width * height) {
    throw new RangeError('global relief dimensions');
  }
  const bytes = new Uint8Array(headerBytes + width * height * 4), view = new DataView(bytes.buffer);
  bytes.set(Array.from(magic, char => char.charCodeAt(0)));
  [1, width, height, contract.VERTICAL_CRS].forEach((value, i) => view.setUint32(8 + i * 4, value, true));
  for (let i = 0; i < elevations.length; i++) {
    const value = Math.fround(elevations[i]);
    if (!Number.isFinite(value) || value < contract.MIN_HEIGHT_M || value > contract.MAX_HEIGHT_M) throw new RangeError('global relief elevation');
    view.setFloat32(headerBytes + i * 4, value, true);
  }
  return bytes;
}
