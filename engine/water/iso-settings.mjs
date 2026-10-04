import { massWindowUnits } from './mass-window.mjs';

export function packLiquidIsoSettings({ dimensions, subdivisions = 4, glassDimensions,
  floorY, particleCount, particleVolumeM3, quantum = 2 ** -40,
  maxQueries = 12, queueCapacity = 65536 } = {}) {
  if (!Array.isArray(dimensions) || dimensions.length !== 3
    || Array.from(dimensions).some(v => !Number.isInteger(v) || v < 2 || v > 64)) throw new RangeError('invalid iso lattice');
  if (!Number.isInteger(subdivisions) || ![1, 2, 4, 8, 16].includes(subdivisions)
    || !Number.isInteger(particleCount) || particleCount < 1 || particleCount > 8192
    || !Number.isInteger(maxQueries) || maxQueries < 1 || maxQueries > 32
    || !Number.isInteger(queueCapacity) || queueCapacity < 1 || queueCapacity > 65536) throw new RangeError('invalid iso work bound');
  if (!Array.isArray(glassDimensions) || glassDimensions.length !== 4
    || Array.from(glassDimensions).some(v => typeof v !== 'number' || !Number.isFinite(v))) throw new RangeError('invalid glass dimensions');
  const glass = glassDimensions.map(Math.fround), floor = Math.fround(floorY), volume = Math.fround(particleVolumeM3);
  if (glass.some(v => !(v >= 2 ** -126 && v <= 4096)) || glass[1] <= glass[0] || glass[3] >= glass[2]
    || typeof floorY !== 'number' || !Number.isFinite(floor) || Math.abs(floor) > 4096
    || typeof particleVolumeM3 !== 'number' || !(volume >= 2 ** -126 && volume < 1e30)) throw new RangeError('invalid iso physical metrics');
  const nodeCount = dimensions.reduce((a, b) => a * b, 1);
  const cellCount = dimensions.reduce((a, b) => a * (b - 1), 1);
  const window = massWindowUnits(particleCount * volume, quantum);
  if (window.lower < 1n || window.upper > (1n << 64n) - 1n) throw new RangeError('iso mass window exceeds u64');
  const pair = v => [Number(v & 0xffffffffn), Number(v >> 32n)];
  const volumeWords = new Uint32Array(28), values = new Float32Array(volumeWords.buffer);
  volumeWords.set([...dimensions, subdivisions, cellCount, 1, 1, 0]);
  values.set(glass, 8); values[25] = floor;
  const policyWords = new Uint32Array([...pair(window.lower), ...pair(window.upper), maxQueries, cellCount, 0, 0, 0, 0, 0, 0]);
  const volumeBits = new Uint32Array(new Float32Array([volume]).buffer)[0];
  return { volumeWords, policyWords, initWords: new Uint32Array([...dimensions, nodeCount, maxQueries, particleCount, volumeBits, 0]),
    dimensionsWords: new Uint32Array([...dimensions, nodeCount]), cellCount, nodeCount, maxQueries, queueCapacity, quantum };
}
