import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const context={window:{}};
for(const path of ['../../shaders/webgpu/wgsl-module-selector.js','./local-terrain-cover-transform.js'])vm.runInNewContext(readFileSync(
  new URL(path,import.meta.url),'utf8'),context);
export const installLocalTerrainCover=context.window.EngineShaderChunks.webgpuRay.installLocalTerrainCoverWGSL;
