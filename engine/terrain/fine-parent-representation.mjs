import { FINE_PARENT_TRACE_WORDS, FINE_PARENT_TRACE_TAG, FINE_PARENT_TRACE_VERSION } from './fine-parent-trace-contract.mjs';

/** Optional GPU representation only; never replaces the physical field object. */
export function packFineParentDomainRelief(field, { radius, frame, enabled = false } = {}) {
  if (typeof enabled !== 'boolean' || typeof field?.gpuPacket !== 'function') throw TypeError('Fine parent representation policy/field');
  const legacy = field.gpuPacket(radius, frame);
  if (!enabled || legacy[9] === 0 || ![1, 3, 4].includes(legacy[0])) return legacy;
  if (legacy[0] >= 3 && legacy[legacy[15]] !== 1) return legacy;
  let parent = field;
  const seen = new Set();
  while (parent?.parentRelief) {
    if (seen.has(parent) || seen.size >= 8) throw Error('Cyclic relief source parents');
    seen.add(parent); parent = parent.parentRelief;
  }
  if (typeof parent?.fineParentTraceMetadata !== 'function') throw Error('Owned fine producer did not supply requested trace representation');
  const { offset: end, words } = parent.fineParentTraceMetadata(radius);
  if (words?.length !== FINE_PARENT_TRACE_WORDS || end !== legacy[9] + 602 * 602
    || words[0] !== FINE_PARENT_TRACE_TAG || words[1] !== FINE_PARENT_TRACE_VERSION) {
    throw Error('Owned fine producer did not supply requested trace representation');
  }
  if (legacy[0] === 1) {
    if (legacy.length !== end || legacy[15] !== 0) throw Error('Fine representation source extent');
    const result = new Float32Array(end + FINE_PARENT_TRACE_WORDS);
    result.set(legacy); result[15] = end; result.set(words, end); return result;
  }
  const oldDescriptor = legacy[15], camera = legacy[0] === 4 ? legacy[oldDescriptor + 37] : null;
  if (oldDescriptor !== end || legacy[oldDescriptor] !== 1 || legacy[oldDescriptor + 1] !== 0) {
    throw Error('Point representation parent differs from owned fine source');
  }
  const result = new Float32Array(legacy.length + FINE_PARENT_TRACE_WORDS);
  result.set(legacy.subarray(0, end));
  result.set(words, end);
  result.set(legacy.subarray(end), end + FINE_PARENT_TRACE_WORDS);
  const descriptor = oldDescriptor + FINE_PARENT_TRACE_WORDS;
  result[15] = descriptor;
  result[descriptor + 1] = end;
  result[descriptor + 2] += FINE_PARENT_TRACE_WORDS;
  if (camera !== null) {
    const nextCamera = camera + FINE_PARENT_TRACE_WORDS;
    if (!Number.isInteger(camera) || camera < oldDescriptor + 40 || camera + 40 > legacy.length
      || legacy[camera] !== 1 || legacy[camera + 1] !== 0) throw Error('Paired point representation camera descriptor');
    result[descriptor + 37] = nextCamera;
    result[nextCamera + 1] = end;
    result[nextCamera + 2] += FINE_PARENT_TRACE_WORDS;
  }
  return result;
}
