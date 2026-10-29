import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const context={window:{}};
for(const file of ['wgsl-module-selector','ray-local-terrain-cover'])vm.runInNewContext(readFileSync(
  new URL(`../../shaders/webgpu/${file}.js`,import.meta.url),'utf8'),context);
export const installLocalTerrainCover=context.window.EngineShaderChunks.webgpuRay.installLocalTerrainCoverWGSL;
