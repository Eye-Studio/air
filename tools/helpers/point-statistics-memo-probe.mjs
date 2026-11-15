import { memoizePointStatistics } from '../research/point-statistics-memo.mjs';

/** QA only: every invocation replays the complete ordered input stream.
 * Input: two vec4f per query (position/descriptor, direction/safe distance).
 * Output: two vec4f per query (actual local result, cumulative cache counters).
 * Dispatch two invocations and repeat the dispatch to test private-state reset.
 * Counter-instrumented shaders are excluded from performance measurements. */
export function createPointStatisticsMemoProbe(source, selector, { instrument = false, queryMode = 'local' } = {}) {
  if (typeof instrument !== 'boolean') throw TypeError('Explicit instrumentation boolean required');
  if (!['local','roots'].includes(queryMode)) throw TypeError('Explicit local or roots query mode required');
  const entryPoint = 'pointStatsProbeMain';
  if (/\bpointStatsProbe\w*\b/.test(selector.maskStageComments(source))) throw Error('Probe namespace collision');
  let cached = memoizePointStatistics(source, selector);
  if (instrument) {
    cached = `var<private> pointStatsProbeHits: u32;
var<private> pointStatsProbeMisses: u32;
` + cached.replace('    pointStatsMemoValid = true;', `    pointStatsMemoValid = true;
    pointStatsProbeMisses += 1u;
  } else {
    pointStatsProbeHits += 1u;`);
  }
  const entry = metrics => `
@group(3) @binding(0) var<storage, read> pointStatsProbeInputs: array<vec4f>;
@group(3) @binding(1) var<storage, read_write> pointStatsProbeResults: array<vec4f>;
@compute @workgroup_size(1)
fn ${entryPoint}(@builtin(global_invocation_id) gid: vec3u) {
  let count = arrayLength(&pointStatsProbeInputs) / 2u;
  let offset = gid.x * count * 2u;
  if (offset + count * 2u > arrayLength(&pointStatsProbeResults)) { return; }
  for (var i = 0u; i < count; i += 1u) {
    let p = pointStatsProbeInputs[i * 2u];
    let ray = pointStatsProbeInputs[i * 2u + 1u];
    ${queryMode==='roots'?'let root = intersectGlobalReliefDistance(p.xyz, ray.xyz, 0.01, ray.w);\n    let local = vec3f(root, 0.0, 0.0);':'let local = globalReliefPointLocalTrace(u32(p.w), p.xyz, ray.xyz, ray.w);'}
    pointStatsProbeResults[offset + i * 2u] = vec4f(local, 1.0);
    pointStatsProbeResults[offset + i * 2u + 1u] = ${metrics};
  }
}
`;
  return Object.freeze({
    entryPoint, inputWords:8, outputWords:8, instrumented:instrument,
    canonical:selector.selectStageModuleSource(source + entry('vec4f(0.0)'), entryPoint),
    cached:selector.selectStageModuleSource(cached + entry(instrument
      ? 'vec4f(f32(pointStatsProbeHits), f32(pointStatsProbeMisses), 0.0, 0.0)' : 'vec4f(0.0)'), entryPoint),
  });
}
