import { assertSinglePointReliefPacket } from '../../engine/terrain/relief-source-capability.mjs';

/** Research-only source-grid statistics, not a new traversal or bounds proof.
 * Validate logical bytes only; the appended GPU payload is not a logical packet.
 * Offsets/counts are float words; bytes is the complete GPU allocation size.
 */
export function appendPointLocalStatistics(logicalPacket) {
  assertSinglePointReliefPacket(logicalPacket);
  const d = logicalPacket[15];
  const w = logicalPacket[d + 11], h = logicalPacket[d + 15];
  if (w < 4 || h < 4) throw RangeError('Point statistics require a valid 4x4 window');
  const data = logicalPacket[d + 2] >>> 0;
  const width = w - 3, height = h - 3;
  const logicalFloatCount = logicalPacket.length;
  const headerOffset = logicalFloatCount, tableOffset = headerOffset + 8;
  const gpuPacket = new Float32Array(tableOffset + width * height * 6);
  // Copy raw words to preserve the entire prefix, including signed zero bits.
  new Uint32Array(gpuPacket.buffer).set(new Uint32Array(
    logicalPacket.buffer, logicalPacket.byteOffset, logicalFloatCount));
  gpuPacket.set([8123457, 1, logicalFloatCount, width, height, 6, w, h], headerOffset);
  let out = tableOffset;
  for (let y0 = 0; y0 < height; y0++) {
    for (let x0 = 0; x0 < width; x0++) {
      let dxMin = Math.fround(1e30), dxMax = -Math.fround(1e30);
      let dyMin = Math.fround(1e30), dyMax = -Math.fround(1e30);
      let heightMin = Math.fround(1e30), heightMax = -Math.fround(1e30);
      for (let y = 0; y < 4; y++) {
        const row = data + (y0 + y) * w + x0;
        for (let x = 0; x < 4; x++) {
          const value = logicalPacket[row + x];
          heightMin = Math.min(heightMin, value);
          heightMax = Math.max(heightMax, value);
          if (x > 0) {
            const dx = Math.fround(value - logicalPacket[row + x - 1]);
            dxMin = Math.min(dxMin, dx); dxMax = Math.max(dxMax, dx);
          }
          if (y > 0) {
            const dy = Math.fround(value - logicalPacket[row + x - w]);
            dyMin = Math.min(dyMin, dy); dyMax = Math.max(dyMax, dy);
          }
        }
      }
      gpuPacket.set([dxMin, dxMax, dyMin, dyMax, heightMin, heightMax], out);
      out += 6;
    }
  }
  return { gpuPacket, logicalFloatCount, headerOffset, tableOffset, width, height,
    bytes: gpuPacket.byteLength };
}
