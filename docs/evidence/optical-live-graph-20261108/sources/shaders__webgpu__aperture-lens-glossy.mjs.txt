import { compactDryGlossy } from './glossy-dry-compact.mjs';
import { adaptOpticalCameraStage, OPTICAL_STAGE_BINDINGS } from './optical-stage-camera.mjs';

/** Isolated dry optical candidate; deliberately not registered in the runtime. */
export function createLensStateGlossy({ h, graph, params } = {}) {
  if (params?.primaryWater !== false || params?.primarySkyDeferred !== false)
    throw Error('Optical Glossy requires dry, non-deferred primary transport');
  const compact = compactDryGlossy({ h, graph, params });
  const files = {};
  for (const [i, name] of compact.manifest.stages.entries()) {
    const phase = compact.manifest.stageOrder[i];
    files[name] = adaptOpticalCameraStage({ h, source: compact.files[name], params,
      entryPoint: 'glossyMain', laneCount: compact.manifest.dispatchWorkgroupsZ[phase] });
  }
  return { ...compact, files, manifest: { ...compact.manifest,
    opticalState: structuredClone(OPTICAL_STAGE_BINDINGS),
    scope: 'Stored primary lens shared by all dry Glossy lanes; no runtime or image-quality acceptance.' } };
}
