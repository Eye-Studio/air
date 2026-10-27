// The ordinary browser/native relief assembly owns the kernel; QA uses the same source.
import './global-relief.js';
export const POINT_HEIGHT_FIELD_WGSL = globalThis.EngineShaderChunks.webgpuRay.createPointHeightFieldWGSL();
