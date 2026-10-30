import { applyParentERPDirectionalSource, PARENT_ERP_CANDIDATE_REVISION } from './parent-erp-directional.mjs';

// Isolated solar/body-query workload candidate. Point blend is NOT transformed.
// Ideal geometry: for A=R+minH-4>0 and B=R+maxH+4, start radius in [A,B]
// and reach <= (1.5/cellsPerRadian)*(.999*A) imply inner/outer containment
// for ANY direction by |radius(t)-radius(0)| <= travelled distance.
// The .001 padding exceeds the ~.000437 maximum angular reach ratio.
// Projection/trig/interval/mix/f32 errors still have only empirical margins;
// this is NOT portable enclosure, root-equivalence or performance acceptance.
export const SOLAR_PARENT_ERP_CANDIDATE_REVISION = 'all-rays-padded-v1';

function replaceOnce(source, from, to) {
  if (source.split(from).length !== 2) throw Error('Solar parent ERP helper anchor drift');
  return source.replace(from, to);
}

export function applySolarParentERPSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function') throw TypeError('Solar parent ERP source and functionRange required');
  if (PARENT_ERP_CANDIDATE_REVISION !== 'positive-grazing-v3') throw Error('Solar parent ERP revision drift');
  const parent = applyParentERPDirectionalSource(source, functionRange);
  const range = functionRange(parent, 'parentERPDirectionalTrace');
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
    || range.start < 0 || range.end <= range.start || range.end > parent.length
    || range.text !== parent.slice(range.start, range.end)) throw Error('Solar parent ERP helper range drift');
  let helper = range.text.replace(/\r\n/g, '\n'), hash = 2166136261;
  for (const c of helper) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== 0x20b975e0) throw Error('Solar parent ERP helper pin drift');
  helper = replaceOnce(helper,
    '  // Radius envelopes assume an exterior segment before its first root.\n  // Interior/near-band starts retain the original bound instead.',
    '  // Keep the positive-field guard; interior/near-band starts fall back.');
  helper = replaceOnce(helper,
    '  // Cost admission only: the old certified trace remains the fallback.\n  if (!(abs(direction.y) < 0.999999) || abs(dot(rd, direction)) > 0.05 * rdLen) { return invalid; }',
    `  if (!(abs(direction.y) < 0.999999)) { return invalid; }
  let currentHeight = globalReliefRadialAltitude(pos);
  if (!(abs(currentHeight) < 1e20 && currentHeight >= globalRelief[4] - 4.0
    && currentHeight <= globalRelief[5] + 4.0)) { return invalid; }`);
  helper = replaceOnce(helper,
    '  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;',
    '  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.999;');
  helper = replaceOnce(helper,
    '  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.0001;',
    '  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.001;');
  return parent.slice(0, range.start) + helper + parent.slice(range.end);
}

/** First graph target is ONLY SpecularSolarLighting, never SpecularExpand. */
export function applySolarParentERPGraph(graph, functionRange) {
  const file = 'specular-solar-lighting.wgsl';
  if (graph?.manifest?.entryPoint !== 'specularMain' || typeof graph?.files?.[file] !== 'string') {
    throw TypeError('SpecularSolarLighting graph required');
  }
  return { ...graph, files: { ...graph.files, [file]: applySolarParentERPSource(graph.files[file], functionRange) } };
}
