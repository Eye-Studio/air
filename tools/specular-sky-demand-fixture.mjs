import { readFile, writeFile, mkdir, cp } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { deriveSceneAbi } from '../native/tools/scene-abi.mjs';

const root = resolve(import.meta.dirname, '..');
const host = { window: {} }; vm.createContext(host);
for (const file of ['wgsl-module-selector.js', 'ray-header.js', 'ray-intersections.js'])
  vm.runInContext(await readFile(join(root, 'shaders/webgpu', file), 'utf8'), host);
const ray = host.window.EngineShaderChunks.webgpuRay;
const selector = host.window.EngineWgslModuleSelector;
const raw = ray.createRayHeaderWGSL(32, true);
const headerEntry = `@compute @workgroup_size(1) fn skyDemandHeaderMain() {
  let a=uResolution(); let b=uEyeOffsetX(); let c=uCamPos();
  let d=uBodyCenter(); let e=uCameraHeight(); let f=uGravityBodyRadius();
}`;
const hash = selector.functionRange(ray.createRayIntersectionsWGSL(), 'hash').text;
const selected = selector.selectStageModuleSource(raw + hash + headerEntry, 'skyDemandHeaderMain');
const header = selected.replace(/@compute\s+@workgroup_size\(1\)\s+fn skyDemandHeaderMain\(\)\s*\{[^}]*\}/, '');
const directory = resolve(process.argv[2] ?? 'docs/evidence/specular-sky-demand-2026-11-02/fixture');
await mkdir(join(directory, 'rhi'), { recursive: true });
await mkdir(join(directory, 'shaders/webgpu'), { recursive: true });
const files = ['rhi/specular-sky-demand.mjs', 'shaders/webgpu/specular-sky-demand.mjs', 'shaders/webgpu/wgsl-module-selector.js'];
const hashes = {};
for (const file of files) {
  const bytes = await readFile(join(root, file));
  hashes[file] = createHash('sha256').update(bytes).digest('hex');
  await cp(join(root, file), join(directory, file));
}
await cp(join(root, 'tests/specular-sky-demand-gpu.html'), join(directory, 'index.html'));
await writeFile(join(directory, 'fixture.json'), JSON.stringify({ header, abi: deriveSceneAbi(raw).structs.FrameUniforms, hashes }));
console.log(JSON.stringify({ directory, hashes }));
