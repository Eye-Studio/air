const compact = source => source.replace(/\s+/g,'');
const current = compact(`// Reuse the identical body query above; positive roots clip the same segment.
  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);`);
const original = compact('let atmosphere = integrateAtmosphere(rd, -1.0);');

// Preserve the independent historical emitter hashes, not a new golden output.
export function restoreSkyBodyReuseHistory(source) {
  const normalized=compact(source);
  if(normalized.split(current).length!==2)throw Error('Expected one exact reviewed sky body reuse');
  return normalized.replace(current,original);
}
