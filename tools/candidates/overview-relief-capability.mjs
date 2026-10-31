/** Diagnostic admission only, not a renderer generation/publication owner.
 * Call against owned bytes; this descriptor does not make a mutable array safe
 * for a later upload. Bounds/Lipschitz certification still belongs to the
 * verified world-data producer. Fine/point upgrades need another shader cohort.
 */
export function assertOverviewReliefPacket(packet) {
  if (!(packet instanceof Float32Array) || packet.length < 20
      || typeof SharedArrayBuffer !== 'undefined' && packet.buffer instanceof SharedArrayBuffer) {
    throw TypeError('Owned Float32Array overview packet required');
  }
  if (packet[0] !== 1 || packet[1] !== 1) throw RangeError('Overview-v1 enabled packet required');
  const width = packet[2], height = packet[3];
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || width > 4320
      || height < 2 || height > 2160 || width !== height * 2 || packet.length !== 16 + width * height) {
    throw RangeError('Overview packet extent');
  }
  const [minimum, maximum, bound, north, south] = packet.subarray(4, 9);
  if (![minimum, maximum, bound, north, south].every(Number.isFinite)
      || minimum < -12000 || maximum > 10000 || maximum < minimum
      || bound < 1 || bound > 10000 || north < minimum || north > maximum || south < minimum || south > maximum) {
    throw RangeError('Overview packet bounds');
  }
  for (let i = 9; i < 16; i++) if (packet[i] !== 0) throw RangeError('Overview packet cannot contain fine/point metadata');
  for (let i = 16; i < packet.length; i++) {
    if (!Number.isFinite(packet[i]) || packet[i] < minimum || packet[i] > maximum) {
      throw RangeError('Overview packet elevation envelope');
    }
  }
  return Object.freeze({ kind: 'overview-v1/no-fine/no-point', width, height, floatCount: packet.length });
}
