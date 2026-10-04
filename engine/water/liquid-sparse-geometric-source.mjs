/** Assemble the existing compensated geometric core, not a parallel algorithm. */
export function assembleLiquidSparseGeometric(sparseSource, geometricSource) {
  if (typeof sparseSource !== 'string' || !sparseSource.trim()
    || typeof geometricSource !== 'string') throw new TypeError('sparse/geometric WGSL required');
  const split = geometricSource.indexOf('\nfn geoStatusReady(');
  if (split < 0 || geometricSource.indexOf('\nfn geoStatusReady(', split + 1) >= 0) {
    throw new Error('unique geometric numerical core required');
  }
  let core = geometricSource.slice(0, split);
  const uniform = /struct GeoUniforms \{[^}]*\}/g;
  if ([...core.matchAll(uniform)].length !== 1) throw new Error('geometric uniform boundary changed');
  core = core.replace(uniform, '');
  const bindings = /^@group\(0\) @binding\([0-6]\) var<[^\n]+;$/gm;
  if ([...core.matchAll(bindings)].length !== 7) throw new Error('geometric binding boundary changed');
  core = core.replace(bindings, '');
  if (/@group\b|\bgeoUniforms\b/.test(core)) throw new Error('numerical core contains GPU bindings');
  if (/\bfn\s+geo\w+|\bstruct\s+GeoAccumulator/.test(sparseSource)) {
    throw new Error('sparse field must not redefine geometric core');
  }
  return `${core}\n\n${sparseSource}`;
}
