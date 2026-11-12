import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadHeadlessRhiHost } from './helpers/headless-rhi-host.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const [dawn, destination, sourceRoot = '.'] = process.argv.slice(2);
if (!dawn || !destination) throw Error('Usage: post-session-cache-gpu <dawn/index.js> <fresh-output> [source-root]');
const out = resolve(destination); await mkdir(out);
const report = { scope: 'Real post pipeline creation/reuse, not dispatch, image, whole-scene startup or FPS', passed: false, errors: [] };
const deadline = setTimeout(() => { console.error('Post cache GPU owner deadline 180s; no retry'); process.exit(124); }, 180000);
try {
  const api = await import(pathToFileURL(resolve(dawn)).href);
  Object.assign(globalThis, api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter, 'hardware adapter required');
    report.adapter = { vendor: adapter.info.vendor, device: adapter.info.device, description: adapter.info.description };
    const device = await adapter.requestDevice();
    device.addEventListener('uncapturederror', event => report.errors.push(event.error.message));
    try {
      const host = await loadHeadlessRhiHost({ gpu, sourceRoot: resolve(sourceRoot), globals: api.globals });
      await writeFile(join(out, 'sources.json'), JSON.stringify(host.provenance, null, 2), { flag: 'wx' });
      const cache = host.window.EngineWebGPUPipelineCache.create();
      const stages = []; let active = [];
      const options = { canvasFormat: 'bgra8unorm', pipelineCache: cache,
        onStage: async (name, build) => { const start = performance.now(); const result = await build();
          active.push({ name, elapsedMs: performance.now() - start }); return result; } };
      device.pushErrorScope('validation');
      const first = await host.window.EngineWebGPUPipelines.createWebGPUPostPipelines(device, options);
      stages.push(active); active = [];
      const firstStats = cache.snapshot(device);
      const second = await host.window.EngineWebGPUPipelines.createWebGPUPostPipelines(device, options);
      stages.push(active);
      for (const name of ['postPipeline', 'tileMaxPipeline', 'tileNeighborPipeline']) assert.equal(first[name], second[name]);
      report.first = firstStats; report.second = cache.snapshot(device); report.stages = stages;
      assert.equal(report.first.moduleRequests, 2); assert.equal(report.first.pipelineRequests, 3);
      assert.equal(report.second.moduleRequests, 2); assert.equal(report.second.pipelineRequests, 3);
      assert.equal(report.second.readyHits, 3);
      const validation = await device.popErrorScope();
      if (validation) report.errors.push(validation.message);
      assert.deepEqual(report.errors, []); report.passed = true;
      await first.stopUpscaleCompilation(); await second.stopUpscaleCompilation();
      cache.retire(device);
    } finally { device.destroy(); }
  });
} catch (error) { report.error = String(error.stack ?? error); process.exitCode = 1; }
finally {
  clearTimeout(deadline);
  await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report));
}
