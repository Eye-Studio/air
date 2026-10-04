/** Reuse the authoritative integer directed-sum helpers; no second GPU algorithm. */
export function assembleLiquidSparseSupport(sparseSource, surfaceSource) {
  if (typeof sparseSource !== 'string' || !sparseSource.trim()
    || typeof surfaceSource !== 'string') throw new TypeError('sparse and surface WGSL required');
  const helpers = ['surface_shift_jam', 'surface_outward_sum'].map(name => {
    const matches = [...surfaceSource.matchAll(new RegExp(`^fn ${name}\\([\\s\\S]*?^\\}`, 'gm'))];
    if (matches.length !== 1) throw new Error(`expected one authoritative ${name}`);
    if (new RegExp(`\\bfn\\s+${name}\\b`).test(sparseSource)) {
      throw new Error(`sparse WGSL must not redefine ${name}`);
    }
    return matches[0][0];
  });
  return `${helpers.join('\n\n')}\n\n${sparseSource}`;
}
