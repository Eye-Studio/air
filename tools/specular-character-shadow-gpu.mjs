import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { PNG } from 'pngjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { runOwnedProcess } from './helpers/owned-process-deadline.mjs';
import { loadCharacterVisibilityPose } from './helpers/character-visibility-reference.mjs';
import { createSpecularCharacterShadowInputs, applyCharacterShadowState } from './helpers/specular-character-shadow-input.mjs';
import { getRocketSpecularLightCases } from './rocket-specular-light-evidence.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const bytes = value => Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);

async function run(dawn, output, sourceRoot) {
  await mkdir(output);
  const pins = {};
  const save = async (name, value) => {
    const data = typeof value === 'string' ? Buffer.from(value) : bytes(value);
    await writeFile(join(output, name), data, { flag: 'wx' });
    pins[name] = { bytes: data.length, sha256: sha(data) };
  };
  const saveJson = (name, value) => save(name, JSON.stringify(value, null, 2) + '\n');
  const { loadRayTransport } = await import(pathToFileURL(join(sourceRoot, 'tests/helpers/ray-transport.mjs')));
  const h = await loadRayTransport('specular');
  const params = { maxSpheres: 32, worldGeometry: false, globalRelief: false,
    primaryWater: false, orbitalGeometry: false, cloudTransport: false, lineLighting: true };
  const canonical = h.manifest.buildSpecularTransportWGSL(h.ray, params);
  const candidate = h.window.EngineSpecularShadowBatchBuilder.createSpecularShadowBatchTransport(
    h.window.EngineSpecularShadowQueryBuilder.createSpecularShadowQueryTransport(canonical, { activeEmitters: true }));
  const contract = candidate.manifest.resourceContract;
  const receiverLoop = contract.queryScheduling === 'receiver-loop';
  assert.equal(candidate.manifest.storageMarker, receiverLoop ? 'external-f32-v3/384+180/receiver-loop' : 'external-f32-v2/384+180/scene-no-water');
  vm.runInNewContext(await readFile(join(sourceRoot, 'rhi/webgpu-pro-pipelines.js'), 'utf8'),
    { window: h.window, GPUShaderStage: { COMPUTE: 4 } });
  const layouts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
  const sourcePins = {};
  for (const file of (await readdir(join(sourceRoot, 'shaders/webgpu'))).filter(name => /\.(js|mjs)$/.test(name))) {
    const path = 'shaders/webgpu/' + file, data = await readFile(join(sourceRoot, path));
    sourcePins[path] = { bytes: data.length, sha256: sha(data) };
  }
  for (const path of ['rhi/webgpu-pro-pipelines.js', 'tests/helpers/ray-transport.mjs']) {
    const data = await readFile(join(sourceRoot, path)); sourcePins[path] = { bytes: data.length, sha256: sha(data) };
  }
  await saveJson('source-provenance.json', { params, files: sourcePins });
  const codes = { reference: canonical.files['specular-lighting.wgsl'],
    query: candidate.files['specular-shadow-query.wgsl'], candidate: candidate.files['specular-lighting.wgsl'] };
  for (const [name, code] of Object.entries(codes)) await save(name + '.wgsl', code);

  const poses = [];
  for (const seconds of [0, .4]) {
    const pose = await loadCharacterVisibilityPose(seconds), lo = [Infinity, Infinity, Infinity], hi = lo.map(() => -Infinity);
    for (let i = 0; i < pose.positions.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], pose.positions[i]); hi[i % 3] = Math.max(hi[i % 3], pose.positions[i]);
    }
    assert.equal(pose.triangleCount, 94800);
    poses.push({ ...pose, bounds: { lo, hi }, packetHash: sha(bytes(pose.packet.data)) });
  }
  assert.notEqual(poses[0].packetHash, poses[1].packetHash);
  const input = createSpecularCharacterShadowInputs({ manifest: canonical.manifest, width: 32, height: 32, bounds: poses[0].bounds });
  const { width, height } = input.metadata, capacity = width * height;
  await save('seed-records.bin', input.records); await save('line-lights.bin', input.lineLights);
  await saveJson('input.json', { metadata: input.metadata, contract, params, poses: poses.map(p => ({
    seconds: p.seconds, bounds: p.bounds, sourceAsset: p.sourceAsset, triangleCount: p.triangleCount,
    vertexCount: p.vertexCount, nodeCount: p.packet.nodeCount, triangleOffset: p.packet.triangleOffset,
    packetBytes: p.packet.data.byteLength, packetHash: p.packetHash })) });

  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    assert.ok(adapter.limits.maxStorageTexturesPerShaderStage >= 8);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 8 } });
    assert.equal(device.limits.maxStorageBuffersPerShaderStage, 8);
    const owned = [], errors = [], states = [], outputs = new Map(); let closing = false, failure, destroyed = 0;
    const own = resource => { owned.push(resource); return resource; };
    const buffer = (size, usage) => own(device.createBuffer({ size, usage }));
    const storage = size => buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
    device.addEventListener('uncapturederror', event => errors.push(event.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    try {
      const uniform = buffer(124 * 4, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const characters = storage(Math.max(...poses.map(p => p.packet.data.byteLength)));
      const lights = storage(input.lineLights.byteLength); device.queue.writeBuffer(lights, 0, input.lineLights);
      const sceneBuffers = new Map([[0, uniform], [7, characters], [12, lights]]);
      for (const [binding, size] of [[1, 2048], [6, 96], [16, 128], [17, 128], [18, 128]]) sceneBuffers.set(binding, storage(size));
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, new Uint8Array([128, 128, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const sceneLayout = omitted => device.createBindGroupLayout({ entries: layouts.sceneLayout.filter(e => !omitted.includes(e.binding)) });
      const originalScene = sceneLayout([]), dryScene = sceneLayout(contract.excludedSceneBindings);
      const sceneGroup = layout => device.createBindGroup({ layout, entries: layouts.sceneLayout
        .filter(e => layout === originalScene || !contract.excludedSceneBindings.includes(e.binding)).map(e => ({ binding: e.binding,
          resource: sceneBuffers.has(e.binding) ? { buffer: sceneBuffers.get(e.binding) }
            : e.binding === 2 ? sampler : dummy.createView() })) });
      const originalSceneGroup = sceneGroup(originalScene), drySceneGroup = sceneGroup(dryScene);
      const targets = device.createBindGroupLayout({ entries: layouts.layouts.specular });
      const targetGroup = device.createBindGroup({ layout: targets, entries: layouts.layouts.specular.map(e => ({ binding: e.binding,
        resource: own(device.createTexture({ size: [width, height], format: e.storageTexture.format,
          usage: GPUTextureUsage.STORAGE_BINDING })).createView() })) });
      const tile = buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(tile, 0, new Uint32Array([0, 0, width, height]));
      const records = { reference: storage(input.records.byteLength), candidate: storage(input.records.byteLength) };
      const flags = storage(capacity * contract.flagStride), poison = new Uint32Array(capacity * contract.flagLanesPerRecord).fill(0x7fc00000);
      const groupLayouts = {}, groups = {}, pipelines = {};
      for (const name of ['reference', 'query', 'candidate']) {
        const entries = [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } },
          ...(name === 'reference' ? [] : [{ binding: 2, visibility: GPUShaderStage.COMPUTE,
            buffer: { type: name === 'query' ? 'storage' : 'read-only-storage' } }])];
        groupLayouts[name] = device.createBindGroupLayout({ entries });
        groups[name] = device.createBindGroup({ layout: groupLayouts[name], entries: [
          { binding: 0, resource: { buffer: records[name === 'reference' ? 'reference' : 'candidate'] } },
          { binding: 1, resource: { buffer: tile, size: 16 } },
          ...(name === 'reference' ? [] : [{ binding: 2, resource: { buffer: flags } }])] });
        const module = device.createShaderModule({ code: codes[name] });
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
        pipelines[name] = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({
          bindGroupLayouts: [name === 'reference' ? originalScene : dryScene, targets, groupLayouts[name]] }), compute: { module, entryPoint: 'specularMain' } });
      }
      const reads = [input.records.byteLength, input.records.byteLength, poison.byteLength].map(size => buffer(size, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST));
      const cases = getRocketSpecularLightCases();
      for (const [poseIndex, pose] of poses.entries()) {
        device.queue.writeBuffer(characters, 0, pose.packet.data);
        const controls = poseIndex === 0 ? [0, 3, 9].map(caseIndex => ({ caseIndex, character: false })) : [];
        for (const { caseIndex, character } of [...cases.map((_, caseIndex) => ({ caseIndex, character: true })), ...controls]) {
          const [lineCount, mode, headlampIntensity] = cases[caseIndex];
          const words = applyCharacterShadowState(input, { mode, lineCount, headlampIntensity, posePacket: pose.packet, character });
          const name = `pose${poseIndex}-case${caseIndex}-${character ? 'character' : 'clear'}`;
          await save(name + '-uniforms.bin', words);
          device.queue.writeBuffer(uniform, 0, words);
          for (const record of Object.values(records)) device.queue.writeBuffer(record, 0, input.records);
          device.queue.writeBuffer(flags, 0, poison);
          const emitterCount = mode > 2.5 && !character ? (headlampIntensity > .001 ? 1 : 0)
            : lineCount === 0 && headlampIntensity <= .001 ? 0 : lineCount + 1;
          const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
          for (const stage of ['reference', ...(emitterCount ? ['query'] : []), 'candidate']) {
            pass.setPipeline(pipelines[stage]); pass.setBindGroup(0, stage === 'reference' ? originalSceneGroup : drySceneGroup);
            pass.setBindGroup(1, targetGroup); pass.setBindGroup(2, groups[stage], [0]);
            pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8), stage === 'query' && !receiverLoop ? emitterCount * 5 : 1);
          }
          pass.end();
          for (const [i, source] of [records.reference, records.candidate, flags].entries()) encoder.copyBufferToBuffer(source, 0, reads[i], 0, i === 2 ? poison.byteLength : input.records.byteLength);
          device.queue.submit([encoder.finish()]); const raw = [];
          for (const read of reads) {
            await read.mapAsync(GPUMapMode.READ);
            try { raw.push(Buffer.from(new Uint8Array(read.getMappedRange()))); } finally { read.unmap(); }
          }
          for (const [i, role] of ['reference', 'candidate', 'flags'].entries()) await save(name + '-' + role + '.bin', raw[i]);
          assert.ok(raw[0].equals(raw[1]), name + ': exact continuation color and all unchanged fields');
          outputs.set(name, raw[1]);
          const png = new PNG({ width, height }), colorOffset = input.metadata.offsets['leaf.color'];
          for (let pixel = 0; pixel < capacity; pixel++) {
            for (let c = 0; c < 3; c++) {
              const value = raw[1].readFloatLE(pixel * 384 + colorOffset + c * 4);
              assert.ok(Number.isFinite(value) && value >= 0, 'Finite nonnegative receiver radiance');
              png.data[pixel * 4 + c] = Math.round((1 - Math.exp(-value * .06)) * 255);
            }
            png.data[pixel * 4 + 3] = 255;
          }
          await save(name + '-candidate.png', PNG.sync.write(png));
          let blocked = 0, visible = 0, untouched = 0;
          for (let record = 0; record < capacity; record++) for (let lane = 0; lane < 45; lane++) {
            const value = raw[2].readFloatLE((record * 45 + lane) * 4);
            const emitter = Math.floor(lane / 5), sample = lane % 5;
            const samples = emitter === 0 ? (mode < .5 ? 1 : mode < 2.5 ? 4 : 1) : mode > 2.5 ? 5 : mode > 1.5 ? 3 : 1;
            const written = emitter < emitterCount && (!receiverLoop || sample < samples && (emitter !== 0 || headlampIntensity > .001));
            if (!written) { assert.ok(Number.isNaN(value)); untouched++; }
            else { assert.ok(value === 0 || value === 1); blocked += value; visible += 1 - value; }
          }
          states.push({ name, poseIndex, caseIndex, character, lineCount, mode, headlampIntensity, emitterCount, blocked, visible, untouched,
            recordsEqual: true, packetHash: pose.packetHash });
          await saveJson('state-' + states.length + '.json', states.at(-1));
        }
      }
      assert.ok(states.some(s => s.character && s.blocked > 0), 'Actual character occlusion must write positive flags');
      assert.ok(states.some(s => s.character && s.visible > 0), 'Visible rays must write zero flags');
      for (const state of states.filter(s => !s.character)) {
        assert.equal(state.blocked, 0, 'Removing actual character must remove blockers');
        const occupied = outputs.get(`pose0-case${state.caseIndex}-character`), clear = outputs.get(state.name);
        let changed = 0;
        for (let pixel = 0; pixel < capacity; pixel++) {
          const at = pixel * 384 + input.metadata.offsets['leaf.color'];
          if (!occupied.subarray(at, at + 12).equals(clear.subarray(at, at + 12))) changed++;
        }
        state.changedReceiverPixels = changed; assert.ok(changed > 0, 'Character flag results must actually change consumed receiver light');
      }
      await device.queue.onSubmittedWorkDone(); assert.deepEqual(errors, []);
    } catch (error) { failure = error; }
    finally {
      closing = true; await device.queue.onSubmittedWorkDone().catch(error => errors.push(String(error)));
      for (const resource of owned.reverse()) {
        try { resource.destroy(); destroyed++; } catch (error) { errors.push(String(error)); }
      }
      try { device.destroy(); } catch (error) { errors.push(String(error)); }
    }
    const result = { schema: 1, diagnosticOnly: true, passed: !failure && errors.length === 0,
      failure: failure ? String(failure.stack) : null, errors, states, limits: { storageBuffers: device.limits.maxStorageBuffersPerShaderStage },
      resources: { created: owned.length, destroyed },
      scope: 'Exact canonical Local versus Query+Local from authored continuation grid and full animated astronaut BVH; not full-frame/browser/performance acceptance.' };
    await saveJson('result.json', result); if (failure) throw failure; assert.deepEqual(errors, []); return result;
  });
  await saveJson('manifest.json', { schema: 1, passed: report.passed, pins });
}

const [dawn, destination, sourceRoot, child] = process.argv.slice(2);
if (child === 'child') await run(resolve(dawn), resolve(destination), resolve(sourceRoot));
else {
  assert.ok(dawn && destination && sourceRoot, 'Dawn module, fresh output, candidate source root required');
  const output = resolve(destination); await mkdir(output); const logs = { stdout: [], stderr: [] };
  const result = await runOwnedProcess(process.execPath, [fileURLToPath(import.meta.url), resolve(dawn), join(output, 'probe'), resolve(sourceRoot), 'child'],
    { deadlineMs: 240000, onOutput(name, data) { logs[name].push(data); } });
  for (const [name, parts] of Object.entries(logs)) await writeFile(join(output, name + '.log'), Buffer.concat(parts));
  await writeFile(join(output, 'owner.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result)); if (!result.passed) process.exitCode = 1;
}
