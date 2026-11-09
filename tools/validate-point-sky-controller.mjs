import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isAbsolute, join } from 'node:path';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createWebGPUPointSkyIndirect } from '../rhi/webgpu-point-sky-indirect.mjs';

/** Pure source assembly/Naga validation; dummy layout adapters are NOT a GPU. */
export async function run([output]) {
  assert.ok(typeof output === 'string' && isAbsolute(output)); await mkdir(output);
  const previous = globalThis.GPUShaderStage;
  globalThis.GPUShaderStage = { COMPUTE: 4 };
  const records = []; let controller;
  try {
    const h = await loadRayTransport('glass'), selector = h.window.EngineWgslModuleSelector;
    const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', { maxSpheres: 1,
      worldGeometry: true, globalRelief: true, orbitalGeometry: false, primaryWater: false,
      cloudTransport: false, lineLighting: false, pruneStageFunctions: false });
    const descriptor = { entries: [0, 16, 18].map(binding => ({ binding, visibility: 4,
      buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage', minBindingSize: 512 } })) };
    const device = { lost: new Promise(() => {}), createBindGroupLayout: spec => ({ spec }),
      createPipelineLayout: spec => ({ spec }) };
    controller = createWebGPUPointSkyIndirect({ device, canonical, selector,
      sceneLayout: {}, sceneLayoutDescriptor: descriptor, indirectLayout: {}, indirectLayoutDescriptor: { entries: [] },
      bodyRadius: 6371000, packInput: () => null,
      async compile(request) {
        const name = `${records.length}-${request.label}.wgsl`;
        await writeFile(join(output, name), request.code, { flag: 'wx' });
        const result = spawnSync(fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)), [],
          { input: request.code, encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
        assert.ifError(result.error); assert.equal(result.status, 0, result.stderr + result.stdout);
        records.push({ name, entryPoint: request.entryPoint, sha256: createHash('sha256').update(request.code).digest('hex'),
          bytes: Buffer.byteLength(request.code), bindGroups: request.bindGroups, naga: result.stdout.trim() });
        return { validationOnly: true };
      } });
    await controller.prepare();
    const report = { scope: 'Actual controller preparation source + Naga only. Dummy layout adapters; no GPU device, pipeline validation, dispatch, image or FPS.', records };
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ scope: report.scope, modules: records.length }));
    return report;
  } finally {
    try { await controller?.dispose(); } finally {
      if (previous === undefined) delete globalThis.GPUShaderStage;
      else globalThis.GPUShaderStage = previous;
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
