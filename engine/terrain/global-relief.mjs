const magic = 'AIRDEM01';
const headerBytes = 32;
const ownedFields = new WeakSet();

export const isOwnedGlobalRelief = field => ownedFields.has(field);

/** Geographic pixel-area grid. EGM2008 orthometric heights, not GPS ellipsoid altitude. */
export function decodeGlobalRelief(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < headerBytes) throw new RangeError('global relief bytes');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(0, 8)) !== magic || view.getUint32(8, true) !== 1
    || view.getUint32(20, true) !== 3855 || view.getUint32(24, true) !== 0
    || view.getUint32(28, true) !== 0) throw new RangeError('global relief header/datum');
  const width = view.getUint32(12, true), height = view.getUint32(16, true);
  if (width < 2 || width > 4320 || height < 2 || height > 2160 || width !== height * 2
    || bytes.byteLength !== headerBytes + width * height * 4) throw new RangeError('global relief dimensions');
  const elevations = new Float32Array(width * height);
  for (let i = 0; i < elevations.length; i++) {
    const value = view.getFloat32(headerBytes + i * 4, true);
    if (!Number.isFinite(value) || value < -12000 || value > 10000) throw new RangeError('global relief elevation');
    elevations[i] = value;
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
  function gpuPacket(radius) {
    if (!Number.isFinite(radius) || radius < 100000) throw new RangeError('global relief body radius');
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
    const innerRadius = radius + minimum;
    if (innerRadius <= radius * 0.5) throw new RangeError('global relief radial domain');
    const lipschitz = Math.sqrt(1 + (northDerivative ** 2 + eastDerivative ** 2) / innerRadius ** 2) * 1.0001;
    const packet = new Float32Array(16 + elevations.length);
    packet.set([1, 1, width, height, minimum, maximum, lipschitz, northPole, southPole]);
    packet.set(elevations, 16);
    return packet;
  }
  const field = Object.freeze({ width, height, verticalDatum: 'EGM2008', verticalCrs: 3855,
    coverage: 'global', sampleHeight, gpuPacket });
  ownedFields.add(field);
  return field;
}

export function encodeGlobalRelief(width, height, elevations) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || width > 4320
    || height < 2 || height > 2160 || width !== 2 * height || elevations?.length !== width * height) {
    throw new RangeError('global relief dimensions');
  }
  const bytes = new Uint8Array(headerBytes + width * height * 4), view = new DataView(bytes.buffer);
  bytes.set(Array.from(magic, char => char.charCodeAt(0)));
  [1, width, height, 3855].forEach((value, i) => view.setUint32(8 + i * 4, value, true));
  for (let i = 0; i < elevations.length; i++) {
    const value = Math.fround(elevations[i]);
    if (!Number.isFinite(value) || value < -12000 || value > 10000) throw new RangeError('global relief elevation');
    view.setFloat32(headerBytes + i * 4, value, true);
  }
  return bytes;
}
