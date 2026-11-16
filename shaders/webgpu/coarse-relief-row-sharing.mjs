// OFF candidate: share identical first-row sampling across polar/interior paths.
export function shareCoarseReliefRows(source, selector) {
  const original = selector.functionRange(source, 'globalReliefCoarseHeight').text;
  const start = original.indexOf('  if (rawY < 0.0) {');
  const rowB = original.indexOf('  let rowB = globalReliefTexel(');
  if (start < 0 || rowB <= start || (original.match(/globalReliefTexel\(/g) ?? []).length !== 8)
    throw Error('Coarse relief row policy changed');
  const branches = original.slice(start, rowB);
  const expected = `  if (rawY < 0.0) {
    let row0 = globalReliefTexel(ix, 0, width, height) * (1.0 - fx)
      + globalReliefTexel(ix + 1, 0, width, height) * fx;
    return northPole + (row0 - northPole) * (rawY + 0.5) * 2.0;
  }
  if (rawY > h - 1.0) {
    let rowS = globalReliefTexel(ix, height - 1, width, height) * (1.0 - fx)
      + globalReliefTexel(ix + 1, height - 1, width, height) * fx;
    return southPole + (rowS - southPole) * (h - 0.5 - rawY) * 2.0;
  }
  let rowA = globalReliefTexel(ix, iy, width, height) * (1.0 - fx)
    + globalReliefTexel(ix + 1, iy, width, height) * fx;
`;
  if (branches !== expected
      || !original.includes('let y = clamp(rawY, 0.0, h - 1.0);'))
    throw Error('Coarse relief clamped-row invariant changed');
  const replacement = original.slice(0, start) + `  let rowA = globalReliefTexel(ix, iy, width, height) * (1.0 - fx)
    + globalReliefTexel(ix + 1, iy, width, height) * fx;
  if (rawY < 0.0) {
    return northPole + (rowA - northPole) * (rawY + 0.5) * 2.0;
  }
  if (rawY > h - 1.0) {
    return southPole + (rowA - southPole) * (h - 0.5 - rawY) * 2.0;
  }
` + original.slice(rowB);
  return source.slice(0, source.indexOf(original)) + replacement
    + source.slice(source.indexOf(original) + original.length);
}
