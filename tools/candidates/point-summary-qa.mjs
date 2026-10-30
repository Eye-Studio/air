import '../../rhi/webgpu-scene-buffers.js';
export { applySpecularPointSummaryGraph } from './specular-point-summary.mjs';
export { installPointSummaryOwnerHost } from './point-summary-owner-host.mjs';
export { appendPointTraceSummaries } from '../../engine/terrain/point-trace-packet.mjs';
export const ownerFactory = globalThis.EngineWebGPUSceneBuffers;
