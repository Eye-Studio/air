import { readFile, writeFile, copyFile, mkdir, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { specializeOverviewReliefSource } from './candidates/overview-relief-source.mjs';
const [sourcePath, directory] = process.argv.slice(2);
if (!sourcePath || !directory) throw Error('Expected frozen source root and served tests directory');
const sourceRoot = resolve(sourcePath), target = resolve(directory);
const revision = 'c2ce0f55462b4a6660dda8a61719f9bf0b27d022';
const sha = data => createHash('sha256').update(data).digest('hex');
const repository = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true }).trim();
const tree = execFileSync('git', ['ls-tree', '-rz', revision, '--', 'shaders/webgpu',
  'engine/water/wave-model.js', 'rhi/webgpu-pro-pipelines.js', 'tests/helpers/ray-transport.mjs'],
{ cwd: repository, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
const hashes = [];
for (const entry of tree.split('\0').filter(Boolean)) {
  const [meta, path] = entry.split('\t'), gitBlob = meta.split(' ')[2];
  const raw = await readFile(join(sourceRoot, path));
  const normalized = Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n'));
  const blob = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  if (blob(raw) !== gitBlob && blob(normalized) !== gitBlob) throw Error('Frozen source drift ' + path);
  hashes.push({ path, gitBlob, sha256: sha(normalized) });
}
if (!hashes.some(x => x.path === 'shaders/webgpu/ray-pass-manifest.js')) throw Error('Missing baseline source');
const known = new Set(hashes.map(x => x.path));
for (const name of await readdir(join(sourceRoot, 'shaders/webgpu'))) {
  if (name.startsWith('ray-') && name.endsWith('.js') && !known.has('shaders/webgpu/' + name)) throw Error('Extra discovered shader ' + name);
}
const { loadRayTransport } = await import(pathToFileURL(join(sourceRoot, 'tests/helpers/ray-transport.mjs')));
const { ray, manifest } = await loadRayTransport('specular');
const context = { window: { EngineRayPassManifest: manifest } };
vm.runInNewContext(await readFile(join(sourceRoot, 'shaders/webgpu/wgsl-module-selector.js'), 'utf8'), context);
vm.runInNewContext(await readFile(join(sourceRoot, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), context);
const selector = context.window.EngineWgslModuleSelector;
const contracts = context.window.EngineWebGPUProPipelines.getProResourceContracts();
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false,
  globalRelief: true, cloudTransport: false, pruneStageFunctions: true, reliefDirectionalBounds: true };
const graph = manifest.buildSpecularTransportWGSL(ray, params);
const baseline = graph.files['specular-solar-lighting.wgsl'];
const candidate = selector.selectStageModuleSource(specializeOverviewReliefSource(baseline, selector.functionRange), 'specularMain');
const layouts = [contracts.sceneLayout, contracts.layouts.specular,
  [{ binding: 0, visibility: 4, buffer: { type: 'storage' } },
    { binding: 1, visibility: 4, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } }]];
const passes = [['candidate', candidate], ['reference', baseline]].map(([id, code]) =>
  ({ id, code, sha256: sha(code), entryPoint: 'specularMain' }));
const flat = layouts.flat();
const requiredLimits = { maxStorageBuffersPerShaderStage: flat.filter(x => x.buffer?.type?.includes('storage')).length,
  maxStorageTexturesPerShaderStage: flat.filter(x => x.storageTexture).length };
await mkdir(target, { recursive: true });
await writeFile(join(target, 'overview-relief-compile.json'), JSON.stringify({ revision, sourceHashes: hashes, params, layouts, requiredLimits, passes,
  scope: 'Frozen production SpecularSolarLighting source and shared RHI explicit layouts; overview-v1 capability partial evaluation. No scene dispatch/admission. Driver cache and order uncontrolled; not cold startup, HDR, FPS or native acceptance.' }));
await copyFile(new URL('../tests/overview-relief-compile.html', import.meta.url), join(target, 'overview-relief-compile.html'));
console.log(JSON.stringify({ revision, sourceFiles: hashes.length, requiredLimits,
  passes: passes.map(({ id, code, sha256 }) => ({ id, bytes: code.length, sha256 })) }));
