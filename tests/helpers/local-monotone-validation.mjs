/** Observes geometric-zero candidates; deliberately does not demand old root bits. */
export function validateLocalMonotonePacket(bits, site, metadata) {
  if (!(bits instanceof Uint32Array) || bits.length % 12 || !bits.length) throw Error('Local root output extent');
  const values = new Float32Array(bits.buffer, bits.byteOffset, bits.length), count = bits.length / 12;
  let hits = 0, rootWordDifferences = 0, attempts = 0, accepted = 0, originalFieldCalls = 0, candidateFieldCalls = 0;
  let maxDistanceDelta = 0, maxAcceptedResidual = 0;
  for (let i = 0; i < count; i++) {
    const at = i * 12, a = values[at], b = values[at + 1], fa = values[at + 4], fb = values[at + 5];
    if (![a, b, fa, fb, values[at + 6], values[at + 7]].every(Number.isFinite)
      || (a >= 0) !== (b >= 0) || bits[at + 2] === 0x7fc00001 || bits[at + 3] === 0x7fc00001
      || bits[at + 8] > 1 || bits[at + 9] > bits[at + 8]
      || bits[at + 10] !== 0x4d4f4e31 || bits[at + 11] !== i) throw Error('Local root pair/completion mismatch: ' + site + '/' + i);
    if (bits[at + 9]) {
      if (!(a >= 0 && b >= .01) || Math.abs(fb) > Math.max(.001, Math.abs(b) * 2e-7) * 1.001)
        throw Error('Accepted root residual mismatch: ' + site + '/' + i);
      maxAcceptedResidual = Math.max(maxAcceptedResidual, Math.abs(fb));
    } else if (bits[at] !== bits[at + 1]) throw Error('Unaccepted root changed: ' + site + '/' + i);
    hits += Number(a >= 0); rootWordDifferences += Number(bits[at] !== bits[at + 1]);
    attempts += bits[at + 8]; accepted += bits[at + 9];
    originalFieldCalls += bits[at + 2]; candidateFieldCalls += bits[at + 3];
    maxDistanceDelta = Math.max(maxDistanceDelta, values[at + 6]);
  }
  if (!hits || hits === count) throw Error('Vacuous hit/miss coverage');
  return { site, pointSHA256: metadata.sha256, rays: count, hits, misses: count - hits,
    rootWordDifferences, attempts, accepted, originalFieldCalls, candidateFieldCalls,
    savedFieldCalls: originalFieldCalls - candidateFieldCalls, maxDistanceDelta, maxAcceptedResidual,
    scope: 'finite root class/residual observations only, not portable first-root proof, image quality or ordinary FPS' };
}
