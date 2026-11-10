import { adaptOpticalCameraStage, OPTICAL_STAGE_BINDINGS } from './optical-stage-camera.mjs';

const stages = ['glass-prepare.wgsl', 'glass-expand.wgsl', 'glass-lighting.wgsl',
  'glass-solar-lighting.wgsl', 'glass-compose.wgsl'];
const lanes = [1, 1, 3, 3, 1];

/** Dry Glass specialization over the exact canonical compact graph, not a new shader algorithm. */
export function createLensStateGlass({ h, graph, params, sourceTransform } = {}) {
  if(sourceTransform!==undefined&&typeof sourceTransform!=='function')throw TypeError('Glass candidate source transform required');
  if (params?.primaryWater !== false || params?.primarySkyDeferred !== false)
    throw Error('Optical Glass requires dry, non-deferred primary transport');
  const canonical = h.manifest.buildGlassTransportWGSL(h.ray, params), m = graph?.manifest;
  if (!m || m.bytesPerPixel !== 1104 || m.recordType !== 'GlassCompactPixel'
      || m.tileABI?.group !== 2 || m.tileABI.binding !== 1 || m.tileABI.bytes !== 16
      || JSON.stringify(m) !== JSON.stringify(canonical.manifest)
      || JSON.stringify(Object.keys(graph.files ?? {})) !== JSON.stringify(stages)
      || stages.some(name => graph.files[name] !== canonical.files[name]))
    throw Error('Expected exact canonical five-stage 1104B tiled Glass graph');
  const files = {};
  for (const [i, name] of stages.entries()) {
    const source=sourceTransform?sourceTransform(graph.files[name],name):graph.files[name];
    if(typeof source!=='string'||!source.length||source.length>4*1024*1024)throw Error('Invalid Glass candidate source');
    files[name] = adaptOpticalCameraStage({ h, source, params, entryPoint: 'glassMain', laneCount: lanes[i] });
  }
  return { ...structuredClone(graph), files, manifest: { ...structuredClone(m),
    opticalState: structuredClone(OPTICAL_STAGE_BINDINGS), dispatchWorkgroupsZ: Object.fromEntries(m.stageOrder.map((phase, i) => [phase, lanes[i]])),
    ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false,
    ...(sourceTransform?{candidateSource:true}:{}),
    scope: 'Stored primary lens with physical Glass medium predicates; no ordinary activation or final bokeh acceptance.' } };
}
