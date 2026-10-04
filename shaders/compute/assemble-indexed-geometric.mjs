/** Reuse the canonical all-pairs numerical core; do not fork support/weight math. */
export function assembleIndexedGeometricWGSL(fieldSource, indexSource, kernelSource) {
  if (![fieldSource, indexSource, kernelSource].every(s => typeof s === 'string' && s.trim())) throw new TypeError('indexed geometric sources required');
  const start = fieldSource.indexOf('fn geoFinite('), end = fieldSource.indexOf('fn geoStatusReady()');
  if (start < 0 || end <= start || fieldSource.lastIndexOf('fn geoFinite(') !== start
    || fieldSource.lastIndexOf('fn geoStatusReady()') !== end) throw new Error('ambiguous geometric math boundary');
  const constants = fieldSource.match(/^const GEO_[^\n]+;/gm);
  const math = fieldSource.slice(start, end);
  if (!constants?.length || !math.includes('fn geoAccumulate(') || !math.includes('fn geoFinish(')
    || math.includes('@group') || math.includes('atomic')) throw new Error('invalid shared geometric math');
  return `${constants.join('\n')}\n${math}\n${indexSource}\n${kernelSource}`;
}
