import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { runOwnedProcess } from './helpers/owned-process-deadline.mjs';
import { controlledParentFixture as actorPlateauFixture, cachedParentRootsShader as actorPlateauShader, checkControlledParentRoots as checkActorPlateau, CONTROLLED_ROOT_STRIDE as ACTOR_PLATEAU_ROOT_STRIDE } from './parent-local-cached-roots.mjs';
import {createParentCacheTextures} from './helpers/parent-cache-textures.mjs';

const PINS = {
  'global-relief.bin': [12886552, '77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945'],
  'query-uniforms-sun-0-horizon.bin': [496, '9c37779fa57f2e4accc34b7bd4fc84cad22dc3bea5375c85d88f7c7c0e49d054'],
  'query-samples-sun-0-horizon.bin': [393216, 'd86cd85596cdc8c2063de03b2e8b6a1fadfbee4a7b0db53fba07c7078a6f95b6'],
  'budget-candidate-atmosphere.wgsl': [69058, '2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5'],
};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const prepareFlag = process.env.AIR_PARENT_LOCAL_CACHED_ROOTS_PREPARE_ONLY;
assert.ok(prepareFlag === undefined || prepareFlag === '0' || prepareFlag === '1', 'Strict preparation flag required');
const prepareOnly = prepareFlag === '1';
const referenceFlag = process.env.AIR_PARENT_LOCAL_EXTENDED_REFERENCE;
assert.ok(referenceFlag === undefined || referenceFlag === '0' || referenceFlag === '1', 'Strict reference flag required');
const referenceStepLimit = 32768;
async function run(dawn, capture, out) {
  await mkdir(out);
  const save = (name, data) => writeFile(join(out, name), typeof data === 'string' || ArrayBuffer.isView(data)
    ? data : JSON.stringify(data, null, 2), { flag: 'wx' });
  const inputs = {};
  for (const [name, [length, hash]] of Object.entries(PINS)) {
    const bytes = await readFile(join(capture, 'probe', name));
    assert.equal(bytes.length, length, name); assert.equal(sha(bytes), hash, name); inputs[name] = bytes;
  }
  const field = inputs['global-relief.bin'], uniforms = inputs['query-uniforms-sun-0-horizon.bin'];
  const fixture = actorPlateauFixture(uniforms, inputs['query-samples-sun-0-horizon.bin'], field);
  fixture.referenceStepLimit = referenceStepLimit;
  const selector = await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8');
  const code = actorPlateauShader(inputs['budget-candidate-atmosphere.wgsl'].toString('utf8'), selector, fixture.cases.length, { referenceStepLimit });
  for (const [name, data] of Object.entries({ 'shader.wgsl': code, 'selector.js': selector,
    'input.bin': fixture.input, 'uniforms.bin': uniforms, 'cases.json': fixture.cases, 'return-classes.json': fixture.returnClasses })) await save(name, data);
  for (const name of ['tools/parent-local-cached-roots-gpu.mjs', 'tools/parent-local-cached-roots.mjs', 'tools/parent-local-controlled-roots.mjs', 'tools/helpers/parent-cache-textures.mjs', 'engine/world/parent-local-grid-cache.mjs', 'shaders/webgpu/parent-local-cached-grid.mjs', 'tools/parent-local-hit-controls.mjs', 'tools/actor-plateau-roots.mjs', 'shaders/webgpu/parent-local-trace.mjs', 'shaders/webgpu/actor-plateau-trace.mjs'])
    await save('source-' + name.replaceAll('/', '__'), await readFile(new URL('../' + name, import.meta.url)));
  if (prepareOnly) {
    await save('prepared.json', { preparedOnly: true, gpuExecuted: false, pins: PINS,
      count: fixture.cases.length, referenceStepLimit, candidateStepLimit: 1024, outputStrideBytes: ACTOR_PLATEAU_ROOT_STRIDE, inputSha256: sha(fixture.input), shaderSha256: sha(code) });
    return;
  }
  const report = { passed: false, diagnosticOnly: true, errors: [], resourcesDestroyed: 0, pins: PINS,
    referenceStepLimit, candidateStepLimit: 1024,
    outputStrideBytes: ACTOR_PLATEAU_ROOT_STRIDE, inputSha256: sha(fixture.input), shaderSha256: sha(code),
    fieldBinding: { packetBytes: field.length, bindingBytes: 20635844,
      scope: 'Historical inferred capacity and zero tail, not independent binding readback' },
    scope: 'Original scalar reference ceiling32768 versus candidate1024, plus independently bracketed controls; no image, timing or FPS acceptance' };
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    report.adapter = { vendor: adapter.info.vendor, device: adapter.info.device };
    const device = await adapter.requestDevice(), resources = [], own = value => (resources.push(value), value);
    let closing = false, scope = true;
    const lost = device.lost.then(info => { if (!closing) report.errors.push(info.message); });
    device.addEventListener('uncapturederror', event => report.errors.push(event.error.message));
    device.pushErrorScope('validation');
    try {
      const upload = (bytes, usage, size = bytes.length) => {
        const buffer = own(device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST }));
        device.queue.writeBuffer(buffer, 0, bytes); return buffer;
      };
      const ub = upload(uniforms, GPUBufferUsage.UNIFORM), ib = upload(fixture.input, GPUBufferUsage.STORAGE);
      const fb = upload(field, GPUBufferUsage.STORAGE, report.fieldBinding.bindingBytes);
      const cache = createParentCacheTextures(device,field,{own}); report.cache=cache.metadata; await save('cache-metadata.json',cache.metadata);
      const size = fixture.cases.length * ACTOR_PLATEAU_ROOT_STRIDE;
      const output = upload(new Uint32Array(size / 4).fill(0x7fc00000), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC, size);
      const readback = own(device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
      const module = device.createShaderModule({ code });
      const diagnostics = (await module.getCompilationInfo()).messages.map(m => ({ type: m.type, message: m.message }));
      await save('diagnostics.json', diagnostics); assert.ok(!diagnostics.some(m => m.type === 'error'));
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'qaActorPlateauRootsMain' } });
      const g0 = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: ub } }, { binding: 18, resource: { buffer: fb } }] });
      const g1 = device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries: [
        { binding: 0, resource: { buffer: ib } }, { binding: 1, resource: { buffer: output } }] });
      const g2 = device.createBindGroup({layout:pipeline.getBindGroupLayout(2),entries:cache.textures.map((texture,binding)=>({binding,resource:texture.createView()}))});
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(pipeline); pass.setBindGroup(0, g0); pass.setBindGroup(1, g1); pass.setBindGroup(2,g2);
      pass.dispatchWorkgroups(Math.ceil(fixture.cases.length / 64)); pass.end();
      encoder.copyBufferToBuffer(output, 0, readback, 0, size); device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const actual = Buffer.from(readback.getMappedRange().slice(0)); readback.unmap(); await save('actual.bin', actual);
      report.counts = checkActorPlateau(fixture, actual);
      const error = await device.popErrorScope(); scope = false; assert.equal(error, null);
      assert.deepEqual(report.errors, []); report.passed = true;
    } finally {
      if (scope) report.validationError = (await device.popErrorScope())?.message ?? null;
      for (const resource of resources.reverse()) {
        if (resource.mapState && resource.mapState !== 'unmapped') resource.unmap(); resource.destroy();
      }
      report.resourcesDestroyed = resources.length; closing = true; device.destroy(); await lost; await save('report.json', report);
    }
  });
}
const [dawn, capture, out, child] = process.argv.slice(2);
assert.ok(dawn && capture && out && process.argv.length === (child ? 6 : 5),
  'Usage: parent-local-cached-roots-gpu.mjs <dawn-module> <pinned-query-capture> <fresh-output>');
assert.ok(!child || child === 'child');
if (child) await run(resolve(dawn), resolve(capture), resolve(out));
else {
  await mkdir(resolve(out)); const logs = { stdout: [], stderr: [] };
  const owner = await runOwnedProcess(process.execPath, [fileURLToPath(import.meta.url), resolve(dawn), resolve(capture), join(resolve(out), 'probe'), 'child'],
    { deadlineMs: 180000, onOutput: (kind, bytes) => logs[kind].push(bytes) });
  for (const [name, chunks] of Object.entries(logs)) await writeFile(join(out, name + '.log'), Buffer.concat(chunks));
  await writeFile(join(out, 'owner.json'), JSON.stringify(owner, null, 2)); console.log(JSON.stringify(owner));
  if (!owner.passed) process.exitCode = 1;
}
