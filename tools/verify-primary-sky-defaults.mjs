import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { registerWaterSecondaryGeometry } from '../shaders/webgpu/water-secondary-registration.mjs';

const root = resolve(import.meta.dirname, '..');
const baseline = process.argv[2] ?? '7ed5a94cc1dfa13ba893d8ab43cee184ce619c95';
if (!/^[0-9a-f]{40}$/.test(baseline)) throw Error('Expected an exact baseline Git revision');
const changed = new Set(['ray-direct-transport-builder.js', 'ray-effects-atmos-entry.js',
  'ray-pass-manifest.js', 'wgsl-module-selector.js']);
function load(previous) {
  const context = { window: {} }; registerWaterSecondaryGeometry(context.window); vm.createContext(context);
  const files = ['engine/water/wave-model.js', 'shaders/webgpu/global-relief.js', 'shaders/webgpu/wgsl-module-selector.js',
    ...readdirSync(resolve(root, 'shaders/webgpu')).filter(name => name.startsWith('ray-') && name.endsWith('.js')
      && name !== 'ray-pass-manifest.js').sort().map(name => 'shaders/webgpu/' + name), 'shaders/webgpu/ray-pass-manifest.js'];
  for (const file of files) {
    let source = readFileSync(resolve(root, file), 'utf8');
    if (previous && changed.has(file.split('/').at(-1))) {
      const result = spawnSync('git', ['show', baseline + ':' + file], { cwd: root, encoding: 'utf8', windowsHide: true });
      if (result.status !== 0) throw Error('Baseline shader source unavailable: ' + file);
      source = result.stdout;
    }
    vm.runInContext(source, context, { filename: file });
  }
  return { ray: context.window.EngineShaderChunks.webgpuRay, manifest: context.window.EngineRayPassManifest };
}
const old = load(true), current = load(false); let checked = 0;
for (const [worldGeometry, primaryWater, globalRelief] of [[true, false, true], [true, false, false], [true, true, true], [false, false, false]]) {
  const params = { maxSpheres: 32, worldGeometry, primaryWater, globalRelief };
  const a = old.manifest.buildDirectTransportWGSL(old.ray, params), b = current.manifest.buildDirectTransportWGSL(current.ray, params);
  for (const file of Object.keys(a.files)) {
    if (a.files[file] !== b.files[file]) throw Error('Default stage changed: ' + file); checked++;
  }
  if (old.manifest.buildRayPassWGSL(old.ray, 'atmosphere', params) !== current.manifest.buildRayPassWGSL(current.ray, 'atmosphere', params)) {
    throw Error('Default atmosphere changed');
  }
  checked++;
}
console.log(JSON.stringify({ baseline, defaultModulesByteIdentical: checked, experimentalEnabled: false,
  scope: 'Exact pre-owner shader factories with current unchanged dependencies; not GPU/image/performance acceptance' }));
