import { snapshotOpticalTemporalFrame } from './optical-temporal-frame.mjs';
import { packAperturePixelFrame } from './aperture-pixel-samples.mjs';

function object(value, keys, required = keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || Reflect.ownKeys(value).some(key => !keys.includes(key))
      || !required.every(key => Object.hasOwn(value, key))) throw TypeError('Invalid optical frame input shape');
}

/** CPU snapshot, not submission/provenance attestation. Pose alone remains a
 * borrowed reference for immediate GPU input staging; do not retain it beyond
 * that call. Typed packet copies are owned mutable bytes, not frozen storage. */
export function snapshotOpticalFrameInput(input, view) {
  object(input, ['pose', 'frame', 'sequence', 'reactivePlan', 'staticWorld', 'spheres']);
  object(view, ['width', 'height']);
  const { width, height } = view;
  if (![width, height].every(v => Number.isInteger(v) && v >= 1 && v <= 16384)
      || width * height > 4 * 1024 ** 2) throw RangeError('Optical frame view bounds');
  const { pose, frame: originalFrame, sequence: originalSequence, reactivePlan, staticWorld, spheres } = input;
  if (typeof staticWorld !== 'boolean' || typeof spheres !== 'boolean') throw TypeError('Explicit optical motion flags required');
  const frame = snapshotOpticalTemporalFrame(originalFrame);
  if (!pose || typeof pose !== 'object' || Array.isArray(pose) || pose.generation !== frame.generation)
    throw RangeError('Optical pose/frame generation mismatch');
  object(originalSequence, ['sampleIndex', 'count', 'seed', 'enabled'], ['sampleIndex', 'count']);
  const { sampleIndex, count, seed = 0, enabled = false } = originalSequence;
  packAperturePixelFrame({ sampleIndex, count, seed, enabled });
  const sequence = Object.freeze({ sampleIndex, count, seed, enabled });
  if (!reactivePlan || typeof reactivePlan !== 'object' || Array.isArray(reactivePlan))
    throw TypeError('Optical reactive plan required');
  const originalBytes = reactivePlan.frameBytes, originalTiles = reactivePlan.tileBytes;
  const tileWords = Math.ceil(width / 8) * Math.ceil(height / 8);
  if (!(originalBytes instanceof Uint8Array) || !(originalBytes.buffer instanceof ArrayBuffer)
      || originalBytes.byteLength !== 32 || !(originalTiles instanceof Uint32Array)
      || !(originalTiles.buffer instanceof ArrayBuffer) || originalTiles.length !== tileWords)
    throw TypeError('Owned optical reactive packets required');
  const frameBytes = originalBytes.slice(), tileBytes = originalTiles.slice();
  const words = new Uint32Array(frameBytes.buffer);
  if (words[0] !== 0 || words[1] !== 0 || words[2] !== width || words[3] !== height
      || words[4] >= width || words[5] >= height || words[6] > 31 || words[7] !== tileWords)
    throw RangeError('Optical reactive packet/view mismatch');
  return Object.freeze({ pose, frame, sequence, reactivePlan: Object.freeze({ frameBytes, tileBytes }), staticWorld, spheres });
}
