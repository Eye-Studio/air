import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadOpticalDepthTransport as loadRayTransport } from '../tests/helpers/optical-depth-transport.mjs';

const root = resolve(import.meta.dirname, '..');
const { ray, manifest } = await loadRayTransport('specular');
const { builder } = await loadRayTransport('glass');
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  lineLighting: false, globalRelief: true, cloudTransport: false, pruneStageFunctions: true };
const original = ray.createRayAtmosphereWGSL;
const baseline = manifest.buildSpecularTransportWGSL(ray, params);
let candidate;
try {
  const cached = ray.createAtmosphereOpticalDepthConsumerWGSL(original());
  ray.createRayAtmosphereWGSL = () => cached;
  candidate = manifest.buildSpecularTransportWGSL(ray, params);
} finally {
  ray.createRayAtmosphereWGSL = original;
}
const context = { window: { EngineRayPassManifest: manifest } };
vm.runInNewContext(await readFile(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), context);
const contracts = context.window.EngineWebGPUProPipelines.getProResourceContracts();
const lutContract = ray.getAtmosphereOpticalDepthLutContract();
const candidateSceneLayout = [...contracts.sceneLayout,
  { binding: lutContract.textureBinding, visibility: 4, texture: { sampleType: 'unfilterable-float' } },
  { binding: lutContract.certificateBinding, visibility: 4, buffer: { type: 'uniform', minBindingSize: 32 } },
];
const passes = [['canonical', baseline], ['optical-depth-lut', candidate]].map(([id, graph]) => {
  const code = builder.selectStageModuleSource(graph.files['specular-solar-lighting.wgsl'], 'specularMain');
  return { id, code, entryPoint: 'specularMain', sha256: createHash('sha256').update(code).digest('hex'),
    sceneLayout: id === 'canonical' ? contracts.sceneLayout : candidateSceneLayout };
});
await mkdir(resolve(root, 'dist/tests'), { recursive: true });
await writeFile(resolve(root, 'dist/tests/optical-depth-compile.json'), JSON.stringify({ params, passes,
  targetLayout: contracts.layouts.specular,
  scope: 'Actual production clear dry-world Specular solar modules, all relief and fallback retained. Driver cache uncontrolled. Compilation only, NOT ordinary startup, image or FPS acceptance.' }));
await copyFile(resolve(root, 'tests/atmosphere-optical-depth-compile.html'), resolve(root, 'dist/tests/atmosphere-optical-depth-compile.html'));
console.log(JSON.stringify({ passes: passes.map(({ id, code, sha256 }) => ({ id, bytes: code.length, sha256 })), defaultsChanged: false }));
