import { createPrimaryPointSeedResource, createLivePointSeedSource } from '../../rhi/primary-point-seed-resource.mjs';
import { POINT_PRIMARY_LAYOUT } from '../../rhi/point-primary-contract.mjs';
import { createPointSeedWriterWGSL } from '../../shaders/webgpu/point-seed-writer.mjs';
import { registerPrimaryPlanetSeed } from '../../shaders/webgpu/primary-planet-seed.mjs';
import { attachPointPrimaryQA } from './point-primary-qa.mjs';
import { createSubmittedPointViewKey } from '../../engine/render/submitted-point-view-key.mjs';

registerPrimaryPlanetSeed(window);
window.EnginePointPrimaryQA = Object.freeze({ attach: attachPointPrimaryQA, viewKey: createSubmittedPointViewKey });
window.EnginePrimaryPointSeedResource = Object.freeze({ layout: POINT_PRIMARY_LAYOUT,
  prepareSource: createLivePointSeedSource,
  create(device, options) {
    const ray = window.EngineShaderChunks.webgpuRay;
    const code = createPointSeedWriterWGSL({ pointFieldWGSL: ray.createPointHeightFieldWGSL('globalRelief'),
      globalReliefWGSL: ray.createGlobalReliefWGSL(), cameraWGSL: ray.createRayProGBufferCommonWGSL(),
      coverageWGSL: ray.createCoverageSamplePatternWGSL() });
    return createPrimaryPointSeedResource(device, { ...options, code });
  },
});
