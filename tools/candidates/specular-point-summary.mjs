import '../../shaders/webgpu/ray-point-trace-summary.js';

/** Derive only dry global SpecularExpand; owner must publish matching tables. */
export function applySpecularPointSummaryGraph(graph) {
  if (graph?.manifest?.primaryWater !== false || graph.manifest.recordType !== 'SpecularCompactPixel'
    || graph.manifest.bytesPerPixel !== 384 || !graph.manifest.tileABI
    || typeof graph.files?.['specular-expand.wgsl'] !== 'string') throw Error('Dry compact Specular graph required');
  return { ...graph, files: { ...graph.files,
    'specular-expand.wgsl': globalThis.EnginePointTraceSummarySource.installPointTraceSummary(graph.files['specular-expand.wgsl']) } };
}
