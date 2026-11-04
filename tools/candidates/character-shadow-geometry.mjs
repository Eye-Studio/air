export { REFERENCE_SHA256, specializeShadowGeometrySource as geometryOnlyShadowSource } from '../character-shadow-specialization.mjs';

export function compareShadowGeometry(reference, candidate) {
  if (reference.nodeCount !== candidate.nodeCount || reference.triCount !== candidate.triCount
      || reference.triangleOffset !== candidate.triangleOffset || reference.data.length !== candidate.data.length) {
    throw Error('Character geometry packet ABI differs');
  }
  const a = new Uint32Array(reference.data.buffer, reference.data.byteOffset, reference.data.length);
  const b = new Uint32Array(candidate.data.buffer, candidate.data.byteOffset, candidate.data.length);
  let checkedWords = 0;
  for (let i = 0; i < a.length; i++) {
    if (i >= reference.triangleOffset && (i - reference.triangleOffset) % 16 >= 9) continue;
    checkedWords++;
    if (a[i] !== b[i]) throw Error(`Character geometry packet word ${i} differs`);
  }
  return checkedWords;
}
