import { readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, resolve, join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runPointPairNumeric } from './run-point-pair-numeric.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { dawnCreateOptions } from './dawn-capture-compile.mjs';

const bufferKind = kind => kind === 'uniform' ? 'uniform' : kind === 'storage' ? 'storage' : null;

/** Single hash-bound fixture through Dawn node-webgpu; report matches native gpu-buffer-fixture schema. */
export async function executePointPairDawnFixture(dawnModule, fixturePath, reportPath) {
  if (typeof dawnModule !== 'string' || !isAbsolute(dawnModule) || typeof fixturePath !== 'string'
      || typeof reportPath !== 'string') throw TypeError('Absolute Dawn module, fixture path and report path required');
  if (!(await stat(dawnModule)).isFile()) throw Error('Dawn entry must be a file');
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
  if (fixture.schema !== 1 || fixture.entryPoint !== 'pointPairNumericMain' || typeof fixture.code !== 'string'
      || !Array.isArray(fixture.buffers) || !Array.isArray(fixture.groups?.[0])
      || fixture.output !== 'result' || !Number.isInteger(fixture.outputBytes)) throw Error('Point-pair fixture contract');
  const root = dirname(fixturePath);
  const api = await import(pathToFileURL(resolve(dawnModule)).href);
  if (!api.create || !api.globals) throw Error('Dawn module must export create and globals');
  Object.assign(globalThis, api.globals);
  const stride = fixture.completion?.strideWords ?? 16;
  const offset = fixture.completion?.offsetWords ?? 15;
  const stamp = fixture.completion?.value ?? 0x70707231;
  const count = fixture.outputBytes / (stride * 4);
  if (!Number.isInteger(count) || count < 1) throw Error('Invalid fixture output layout');
  const report = await withDawnRuntime(api.create(dawnCreateOptions('d3d12')), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    if (!adapter) throw Error('No WebGPU adapter');
    const device = await adapter.requestDevice();
    const errors = [];
    let destroying = false;
    device.addEventListener('uncapturederror', event => errors.push(event.error?.message ?? String(event.error)));
    device.lost.then(info => { if (!destroying || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    const gpuBuffers = [];
  try {
      const loaded = new Map();
      for (const spec of fixture.buffers) {
        if (!spec.id) throw Error('Buffer id required');
        const uniform = bufferKind(spec.kind) === 'uniform';
        const size = Math.max(spec.size ?? 0, uniform ? 16 : 0);
        let bytes = null;
        if (typeof spec.path === 'string') {
          bytes = await readFile(join(root, spec.path));
        } else if (!Number.isInteger(spec.size) || spec.size < 1) {
          throw Error('Buffer path or positive size required');
        }
        const byteLength = bytes?.byteLength ?? spec.size;
        const usage = GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
          | (uniform ? GPUBufferUsage.UNIFORM
            : spec.id === fixture.output ? GPUBufferUsage.STORAGE : GPUBufferUsage.STORAGE);
        const buffer = device.createBuffer({ size: Math.max(byteLength, size), usage });
        if (bytes) device.queue.writeBuffer(buffer, 0, bytes);
        gpuBuffers.push(buffer);
        loaded.set(spec.id, buffer);
      }
      const layout = device.createBindGroupLayout({ entries: fixture.groups[0].map(({ binding, buffer }) => {
        const spec = fixture.buffers.find(b => b.id === buffer);
        const kind = bufferKind(spec?.kind);
        return { binding, visibility: GPUShaderStage.COMPUTE,
          buffer: { type: kind === 'uniform' ? 'uniform' : loaded.get(buffer) === loaded.get(fixture.output) ? 'storage' : 'read-only-storage' } };
      }) });
      const module = device.createShaderModule({ code: fixture.code });
      const messages = (await module.getCompilationInfo()).messages;
      if (messages.some(message => message.type === 'error')) throw Error(JSON.stringify(messages));
      const pipeline = await device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        compute: { module, entryPoint: fixture.entryPoint },
      });
      const entries = fixture.groups[0].map(({ binding, buffer }) => ({
        binding, resource: { buffer: loaded.get(buffer) },
      }));
      const bindGroup = device.createBindGroup({ layout, entries });
      const result = loaded.get(fixture.output);
      const readback = device.createBuffer({ size: fixture.outputBytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      gpuBuffers.push(readback);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      const [x, y, z] = fixture.dispatch;
      pass.dispatchWorkgroups(x, y ?? 1, z ?? 1);
      pass.end();
      encoder.copyBufferToBuffer(result, 0, readback, 0, fixture.outputBytes);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const mapped = readback.getMappedRange();
      const words = Array.from(new Uint32Array(mapped.slice(0, fixture.outputBytes)));
      readback.unmap();
      let completionRecords = 0;
      for (let i = 0; i < count; i++) {
        if (words[i * stride + offset] === stamp) completionRecords++;
      }
      if (await device.popErrorScope() !== null) errors.push('validation scope error');
      if (errors.length) throw Error(errors.join('; '));
      return { schema: 1, status: 'PASS', errors: [], completionRecords, words,
        adapter: adapter.info?.description ?? adapter.info?.device ?? 'unknown', backend: 'd3d12' };
    } finally {
      destroying = true;
      gpuBuffers.forEach(buffer => buffer.destroy());
      device.destroy();
    }
  });
  await writeFile(reportPath, JSON.stringify(report));
  return { exitCode: 0 };
}

export async function runPointPairDawnNumeric(directory, dawnModule, options = {}) {
  return runPointPairNumeric(directory, dawnModule, {
    ...options,
    execute: (executable, args) => executePointPairDawnFixture(executable, args[0], args[1]),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === 'fixture') {
    const [dawn, fixturePath, reportPath] = rest;
    if (!dawn || !fixturePath || !reportPath) throw Error('Usage: run-point-pair-dawn-numeric.mjs fixture <dawn-index.js> <fixture.json> <report.json>');
    const outcome = await executePointPairDawnFixture(dawn, fixturePath, reportPath);
    console.log(JSON.stringify(outcome));
  } else {
    const [directory, dawn, ...extra] = [mode, ...rest];
    if (!directory || !dawn || extra.length) throw Error('Usage: run-point-pair-dawn-numeric.mjs <fixture-dir> <absolute-dawn-index.js>');
    console.log(JSON.stringify(await runPointPairDawnNumeric(directory, dawn)));
  }
}