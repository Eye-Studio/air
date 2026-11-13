import { buildAerialVolume } from './aerial-volume.mjs';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Aerial demand contract changed: ${before}`);
  return source.replace(before, after);
}

/** OFF conservative current-frame demand. No lighting or resolve formula changes. */
export function buildAerialVolumeDemand(window, source, options) {
  const graph = buildAerialVolume(window, source, options);
  const selector = window.EngineWgslModuleSelector;
  const lookup = selector.functionRange(graph.resolve, 'aerialVolumeLookup').text;
  const depthExpression = lookup.match(/  let z = ([\s\S]*?);\n/);
  if (!depthExpression || lookup.match(/  let z = /g)?.length !== 1) throw Error('Volume depth lookup changed');
  const supported = graph.volumeConfig.depthSegments === 32 && graph.volumeConfig.farDistance === 1e6
    && graph.volumeConfig.depthScale === 1 && graph.volumeConfig.tilePixels <= 32;
  const helpers = `
const AERIAL_DEMAND_SUPPORTED: bool = ${supported};
fn aerialDemandUpper(distance: f32) -> u32 {
  let z = ${depthExpression[1]};
  // One extra slice covers a bracket crossing from independent allowed f32
  // evaluation errors between demand and resolve; it is not a depth cutoff.
  return min(AERIAL_VOLUME_SEGMENTS, u32(floor(clamp(z, 0.0, f32(AERIAL_VOLUME_SEGMENTS)))) + 2u);
}
`;
  const demandEntry = `
${helpers}
@group(1) @binding(11) var aerialDemand: texture_storage_2d<r32uint, write>;
@compute @workgroup_size(8, 8, 1)
fn aerialDemandMain(@builtin(global_invocation_id) gid: vec3u) {
  let grid = aerialVolumeGrid();
  if (any(gid.xy >= grid)) { return; }
  let view = vec2u(uResolution());
  // Outside the proved integer/rounding domain, retain the full original work.
  if (!AERIAL_DEMAND_SUPPORTED || any(view > vec2u(65536u))) {
    textureStore(aerialDemand, vec2i(gid.xy), vec4u(AERIAL_VOLUME_SEGMENTS + 1u));
    return;
  }
  let extent = view - vec2u(1u);
  let denominator = max(grid - vec2u(1u), vec2u(1u));
  let lowNode = vec2u(max(vec2i(gid.xy) - vec2i(1), vec2i(0)));
  let highNode = min(gid.xy + vec2u(1u), grid - vec2u(1u));
  // Products fit u32 for admitted view extents <=65535. Integer division rounds
  // outward; two extra pixels cover f32 resolve-coordinate boundary rounding.
  let lower = lowNode * extent / denominator;
  let numerator = highNode * extent;
  let upper = numerator / denominator + select(vec2u(0u), vec2u(1u), numerator % denominator != vec2u(0u));
  let first = vec2u(max(vec2i(lower) - vec2i(2), vec2i(0)));
  let last = min(upper + vec2u(2u), extent);
  var maximum = 0u;
  for (var y = first.y; y <= last.y; y++) {
    for (var x = first.x; x <= last.x; x++) {
      let pixel = proPixelCoord(vec3u(x, y, 0u));
      let distance = textureLoad(gbufHit0, pixel).w;
      // Including ring endpoints is a safe over-cover. Sky and unsupported
      // distances cannot call the volume lookup successfully.
      if (distance > 0.0 && distance <= AERIAL_VOLUME_FAR) {
        maximum = max(maximum, aerialDemandUpper(distance) + 1u);
      }
    }
  }
  textureStore(aerialDemand, vec2i(gid.xy), vec4u(maximum));
}
`;
  const entry = selector.functionRange(graph.producer, 'aerialVolumeMain');
  const attribute = '@compute @workgroup_size(8, 8, 1)';
  const start = graph.producer.lastIndexOf(attribute, entry.start);
  if (start < 0 || graph.producer.slice(start, entry.start).trim() !== attribute)
    throw Error('Volume producer entry attributes changed');
  const demand = graph.producer.slice(0, start) + demandEntry + graph.producer.slice(entry.end);
  const producer = once(graph.producer,
    '@group(1) @binding(10) var aerialField: texture_storage_3d<rgba32float, write>;',
    '@group(1) @binding(10) var aerialField: texture_storage_3d<rgba32float, write>;\n'
      + '@group(1) @binding(11) var aerialDemand: texture_storage_2d<r32uint, read>;');
  const guarded = once(producer, '  textureStore(aerialField, coord, vec4f(0.0));',
    `  textureStore(aerialField, coord, vec4f(0.0));
  let required = textureLoad(aerialDemand, vec2i(gid.xy)).r;
  if (required == 0u || gid.z >= required) { return; }`);
  return Object.freeze({ ...graph, producer: guarded, demand });
}
