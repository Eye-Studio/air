// Small retained-input hardware observation, not a renderer or root replacement.
import { open, readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readCaptureMetadata, requiredLimits, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildPointShellObserverStage } from './point-shell-observer-stage.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(message); };
export async function observePointShell(capture, modulePath, output) {
  const { metadata, stage: solar, metadataBytes, selectedCodeSHA256 } = await readCaptureMetadata(capture, 'specularSolarLighting');
  check(selectedCodeSHA256 === '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd', 'Current Solar required');
  const handle = await open(capture, 'r');
  const input = async (id, size) => {
    const entries = metadata.inputs.filter(x => x.id === id);
    check(entries.length === 1 && entries[0].descriptor.kind === 'buffer', 'Unique input buffer required');
    const parts = entries[0].parts;
    check(parts.length === 1 && parts[0].byteLength >= size, 'Single complete input range required');
    const bytes = Buffer.alloc(size), at = 16 + metadataBytes + parts[0].offset;
    let n = 0;
    while (n < size) { const r = await handle.read(bytes, n, size - n, at + n); check(r.bytesRead > 0, 'Truncated input'); n += r.bytesRead; }
    return bytes;
  };
  let scene, header;
  try { scene = await input('group0:0', 496); header = await input('group0:18', 64); }
  finally { await handle.close(); }
  check(sha(scene) === '7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53', 'Observed root camera/frame changed');
  check(header.readFloatLE(0) === 3, 'Retained v3 source required');
  const maximumHeight = header.readFloatLE(20);
  check(maximumHeight === 6258.6552734375, 'Retained source height changed');
  const args = gunzipSync(await readFile(new URL('../docs/evidence/solar-root-arguments-20261107/arguments.bin.gz', import.meta.url)), { maxOutputLength: 176 });
  check(args.length === 176 && sha(args) === '63e56f801f2b851b82ca711690c7e55554991a2e88f8b623d5309bf559cfa4fc', 'Pinned observed root arguments required');
  const queries = Buffer.alloc(64), heights = Buffer.alloc(16);
  heights.writeFloatLE(maximumHeight);
  for (let i = 0; i < 2; i++) {
    args.copy(queries, i * 32, i * 88, i * 88 + 12);
    args.copy(queries, i * 32 + 16, i * 88 + 12, i * 88 + 24);
    args.copy(queries, i * 32 + 12, i * 88 + 80, i * 88 + 84);
    args.copy(queries, i * 32 + 28, i * 88 + 84, i * 88 + 88);
  }
  const { window } = await loadRayTransport('specular');
  const stage = buildPointShellObserverStage(solar.code, window.EngineWgslModuleSelector, solar.bindGroups);
  await mkdir(output); // Fresh output is a required ownership boundary.
  const save = (name, bytes) => writeFile(join(output, name), bytes, { flag: 'wx' });
  await save('stage.json', JSON.stringify(stage)); await save('scene.bin', scene);
  await save('queries.bin', queries); await save('header.bin', heights);
  const api = await import(pathToFileURL(resolve(modulePath)).href); Object.assign(globalThis, api.globals);
  return withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    check(adapter?.info?.isFallbackAdapter === false, 'Nonfallback hardware required');
    const device = await adapter.requestDevice({ requiredLimits: requiredLimits(stage, adapter.limits) });
    const owned = [], errors = [], outputs = [];
    const uncaptured = event => errors.push(String(event.error?.message ?? event.error));
    device.addEventListener('uncapturederror', uncaptured);
    device.pushErrorScope('validation');
    const buffer = (bytes, usage) => { const b = device.createBuffer({ size: bytes.length, usage }); owned.push(b); device.queue.writeBuffer(b, 0, bytes); return b; };
    let primaryFailure = null;
    try {
      const layouts = stage.bindGroups.map(group => device.createBindGroupLayout(group));
      const module = device.createShaderModule({ code: stage.code });
      const info = await module.getCompilationInfo(); check(!info.messages.some(x => x.type === 'error'), JSON.stringify(info.messages));
      const start = performance.now();
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint: stage.entryPoint } });
      const pipelineMs = performance.now() - start;
      const sceneBuffer = buffer(scene, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const queryBuffer = buffer(queries, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      const heightBuffer = buffer(heights, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const poison = Buffer.alloc(64); for (let k = 0; k < 64; k += 4) poison.writeUInt32LE(0x7fc0a111, k);
      const result = buffer(poison, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
      const readback = device.createBuffer({ size: 64, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); owned.push(readback);
      const groups = layouts.map((layout, i) => device.createBindGroup({ layout, entries: i === 0
        ? [{ binding: 0, resource: { buffer: sceneBuffer } }] : i === 3 ? [
          { binding: 0, resource: { buffer: queryBuffer } }, { binding: 1, resource: { buffer: result } }, { binding: 2, resource: { buffer: heightBuffer } },
        ] : [] }));
      for (const mode of ['normal', 'repeat', 'changed-height', 'omitted']) {
        const changed = Buffer.from(heights); if (mode === 'changed-height') changed.writeFloatLE(maximumHeight + 16);
        device.queue.writeBuffer(heightBuffer, 0, changed); device.queue.writeBuffer(result, 0, poison);
        const encoder = device.createCommandEncoder();
        if (mode !== 'omitted') {
          const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
          groups.forEach((group, i) => pass.setBindGroup(i, group)); pass.dispatchWorkgroups(1); pass.end();
        }
        encoder.copyBufferToBuffer(result, 0, readback, 0, 64); device.queue.submit([encoder.finish()]);
        await readback.mapAsync(GPUMapMode.READ); let raw;
        try { raw = Buffer.from(new Uint8Array(readback.getMappedRange())); } finally { readback.unmap(); }
        if (mode === 'omitted') check(raw.equals(poison), 'Omission negative failed');
        else {
          check(raw.subarray(32).equals(poison.subarray(32)), 'Padding overwritten');
          check(Array.from({ length: 8 }, (_, i) => raw.readFloatLE(i * 4)).every(Number.isFinite), 'Unwritten/nonfinite shell result');
        }
        await save(mode + '.bin', raw); outputs.push({ mode, sha256: sha(raw), words: Array.from({ length: 16 }, (_, k) => raw.readUInt32LE(k * 4)), values: mode === 'omitted' ? null : Array.from({ length: 8 }, (_, k) => raw.readFloatLE(k * 4)) });
      }
      check(outputs[0].sha256 === outputs[1].sha256, 'Repeat mismatch');
      check(outputs[0].sha256 !== outputs[2].sha256, 'Changed source height had no effect');
      await device.queue.onSubmittedWorkDone(); const validation = await device.popErrorScope(); if (validation) errors.push(validation.message);
      check(errors.length === 0, JSON.stringify(errors));
      const report = { schemaVersion: 1, selectedCodeSHA256, stageSha256: sha(stage.code), sceneSha256: sha(scene), queriesSha256: sha(queries), maximumHeight,
        adapter: Object.fromEntries(['vendor','architecture','device','description','isFallbackAdapter'].map(k => [k, adapter.info[k]])), pipelineMs, outputs,
        validationErrors: errors, readbackAccepted: true, negativeControlsPassed: true, portableWgslCertificate: false, performanceAccepted: false, ordinaryAccepted: false };
      await save('report.json', JSON.stringify(report, null, 2)); return report;
    } catch (error) { primaryFailure = error; throw error; }
    finally {
      const cleanupErrors = [];
      const cleanup = async operation => { try { await operation(); } catch (error) { cleanupErrors.push(error); } };
      await cleanup(() => device.queue.onSubmittedWorkDone());
      for (const b of owned.reverse()) await cleanup(() => b.destroy());
      await cleanup(() => device.removeEventListener('uncapturederror', uncaptured));
      await cleanup(() => device.destroy());
      await cleanup(() => save('cleanup.json', JSON.stringify({ errors: cleanupErrors.map(e => String(e?.message ?? e)) })));
      if (cleanupErrors.length) throw new AggregateError([...(primaryFailure ? [primaryFailure] : []), ...cleanupErrors], 'Shell observation cleanup failed');
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  check(process.argv.length === 5, 'Usage: capture.airspc webgpu/index.js NEW_OUTPUT');
  console.log(JSON.stringify(await observePointShell(...process.argv.slice(2))));
}
