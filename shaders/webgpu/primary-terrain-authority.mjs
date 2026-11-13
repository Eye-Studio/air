/** QA-only primary ownership switch. The resident raster mesh supplies visible
 * local terrain; existing footprint masking and secondary intersections remain.
 * Caller must draw the SAME packet generation before lighting for every view. */
export function withRasterPrimaryTerrain(source, functionRange, canonicalBody) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
      || !/\bfn traceMain\(/.test(source) || /rasterPrimaryTerrainAuthority/.test(source)) {
    throw Error('Exclusive canonical Trace module required');
  }
  const range = functionRange(source, 'intersectGravityBodyHit');
  if (typeof canonicalBody !== 'string' || range.text !== canonicalBody)
    throw Error('Complete canonical primary body required');
  const before = 'let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);';
  if (range.text.split(before).length !== 2 || !range.text.includes('gravityBodySphereRootMasked'))
    throw Error('Canonical resident terrain authority seam changed');
  const after = range.text.replace(before,
    '// rasterPrimaryTerrainAuthority: visible resident terrain is supplied before lighting.\n  let terrain = vec4f(-1.0);');
  return source.replace(range.text, after);
}
