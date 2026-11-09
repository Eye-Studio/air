import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildCurrentSkyInterpolationFixture } from './helpers/current-sky-interpolation-fixture.mjs';
import { createWebGPUPointSkyIndirect } from '../rhi/webgpu-point-sky-indirect.mjs';
import { packSkyRadianceFieldInput } from '../rhi/webgpu-sky-radiance-input.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export function summarizePointSkyController(records, coverage) {
  assert.equal(records.length, 3);
  for (const record of records) assert.ok([...record.lookup, ...record.exact, record.energy, record.delta].every(Number.isFinite));
  const lit = records.some(r => r.energy > 1e-4);
  const accuracyPassed = records.every(r => r.energy > 1e-4 ? r.relativeL1 <= .02 : r.delta <= .0002);
  const coveragePassed = coverage.lookup.slice(0, 3).some(Number.isNaN) && coverage.lookup[3] === 7.25
    && coverage.exact.every(Number.isFinite)
    && coverage.exact.every((v, i) => v === records.at(-1).exact[i]);
  return { lit, accuracyPassed, coveragePassed, acceptancePassed: lit && accuracyPassed && coveragePassed };
}
export async function buildPointSkyControllerProgram() {
  const h = await loadRayTransport('glass');
  vm.runInNewContext(await readFile(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'), { window: h.window });
  const contracts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', { maxSpheres: 32,
    worldGeometry: true, globalRelief: true, orbitalGeometry: false, primaryWater: false,
    cloudTransport: false, lineLighting: false, pruneStageFunctions: false });
  return { canonical, selector: h.window.EngineWgslModuleSelector, contracts };
}

/** One full actual consumer pipeline, controlled real floor G-buffer inputs.
 * Radius-zero packet uses the same pipeline's exact fallback as the reference.
 * This is not a camera image, ordinary frontend run, or game FPS benchmark.
 */
export async function run(args) {
  assert.equal(args.length, 2); const [dawn, output] = args;
  assert.ok(args.every(isAbsolute)); await mkdir(output);
  const pins = {}, save = async (name, data) => {
    const bytes = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data);
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  const fixture = await buildCurrentSkyInterpolationFixture(), program = await buildPointSkyControllerProgram();
  const { scene, metadata: m } = fixture, { geometry } = scene;
  await save('fixture.json', JSON.stringify(m)); await save('contracts.json', JSON.stringify(program.contracts));
  const descriptor = { enabled: true, indirectEnabled: true, atmosphereEnabled: true, sunEnabled: true,
    modelRevision: 'controlled-current-earth-v1', bodyId: 'earth', bodyCenter: m.surface.bodyCenter, radius: m.surface.radius,
    anchor: m.anchor, east: m.surface.east, up: m.surface.up, north: m.surface.north,
    sunDirection: m.sunCases[3].direction, sunIntensity: 36, atmosphereDensity: 1, atmosphereThickness: 1, resolution: [64, 32] };
  await save('descriptor.json', JSON.stringify(descriptor));
  const frame = fixture.frames[3].slice(); frame[0] = 1; frame[1] = 1; frame[63] = 1;
  frame[27] = geometry.spheres.length; frame[31] = geometry.boxes.length; frame[123] = 1;
  const spheres = new Float32Array(geometry.spheres.length * 16), boxes = new Float32Array(geometry.boxes.length * 24);
  geometry.spheres.forEach((s, i) => spheres.set([...s.center, s.radius, ...s.color, s.reflectivity, s.roughness, s.emission, 0, 0, ...s.center, 0], i * 16));
  geometry.boxes.forEach((b, i) => boxes.set([...b.center, b.half[0], ...b.axis_x, b.half[1], ...b.axis_y, b.half[2],
    ...b.axis_z, b.reflectivity, ...b.color, b.roughness, b.material_type, 0, 0, 0], i * 24));
  for (const [name, value] of Object.entries({ spheres, boxes, terrain: scene.terrain, relief: scene.relief })) await save(name + '.bin', Buffer.from(value.buffer));
  for (const path of ['tools/point-sky-controller-gpu.mjs', 'rhi/webgpu-point-sky-indirect.mjs',
    'rhi/webgpu-point-sky-producer.mjs', 'shaders/webgpu/admitted-sky-field.mjs']) {
    await save('source-' + path.replaceAll('/', '__'), await readFile(new URL('../' + path, import.meta.url)));
  }
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 6 } });
    const owned = [], errors = [], compiles = [], packets = [], status = [], records = [];
    let closing = false, scoped = false, controller, encoder = null, policyMode = 'lookup';
    const fieldTextures = [];
    const listener = event => errors.push(String(event.error.message)); device.addEventListener('uncapturederror', listener);
    const lost = device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(String(info.message)); });
    const own = value => (owned.push(value), value);
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
      if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b; };
    try {
      device.pushErrorScope('validation'); scoped = true;
      const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
      const uniform = buffer(frame, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const inputs = new Map([[0, uniform], [1, buffer(spheres, storage)], [6, buffer(boxes, storage)],
        ...[7, 12, 17].map(binding => [binding, buffer(new Float32Array(128), storage)]),
        [16, buffer(scene.terrain, storage)], [18, buffer(scene.relief, storage)]]);
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, new Uint8Array([90, 105, 65, 255]), { bytesPerRow: 4 }, [1, 1]);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' }), dummyView = dummy.createView();
      const sceneDescriptor = { entries: program.contracts.sceneLayout }, indirectDescriptor = { entries: program.contracts.layouts.indirect };
      const sceneLayout = device.createBindGroupLayout(sceneDescriptor), indirectLayout = device.createBindGroupLayout(indirectDescriptor);
      const sceneGroup = device.createBindGroup({ layout: sceneLayout, entries: program.contracts.sceneLayout.map(({ binding }) => ({ binding,
        resource: inputs.has(binding) ? { buffer: inputs.get(binding) } : binding === 2 ? sampler : dummyView })) });
      const targets = new Map(program.contracts.bindings.indirect.map(binding => [binding, own(device.createTexture({ size: [1, 1],
        format: binding === 0 ? 'rgba32float' : 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC }))]));
      const indirectGroup = device.createBindGroup({ layout: indirectLayout, entries: program.contracts.bindings.indirect.map(binding =>
        ({ binding, resource: targets.get(binding).createView() })) });
      const geometryState = Object.freeze({ terrain: Object.freeze({ buffer: inputs.get(16), epoch: Object.freeze({}) }),
        relief: Object.freeze({ buffer: inputs.get(18), epoch: Object.freeze({}) }) });
      const ownerDevice = { lost: device.lost, queue: device.queue,
        ...Object.fromEntries(['createBuffer', 'createBindGroup', 'createBindGroupLayout', 'createPipelineLayout']
          .map(name => [name, device[name].bind(device)])),
        createTexture(spec) {
          const texture = device.createTexture(spec);
          if (spec.label === 'point-sky-phase-field') fieldTextures.push(texture);
          return texture;
        } };
      controller = createWebGPUPointSkyIndirect({ device: ownerDevice, canonical: program.canonical, selector: program.selector,
        sceneLayout, sceneLayoutDescriptor: sceneDescriptor, indirectLayout, indirectLayoutDescriptor: indirectDescriptor,
        bodyRadius: descriptor.radius, maxResources: 2,
        packInput(s, origin, maxDistance) {
          const packet = packSkyRadianceFieldInput(s, origin, policyMode === 'lookup' ? maxDistance : 0, true);
          packet[3] = Math.sin(2 * Math.PI / 180); packet[7] = Math.sin(89 * Math.PI / 180);
          packet[11] = 1; packet[15] = 1; packet[18] = -16; packet[19] = 16;
          packets.push({ mode: policyMode, values: Array.from(packet) }); return packet;
        },
        async compile(request) {
          request.assertOpen?.(); const index = compiles.length, name = `${index}-${request.label}.wgsl`;
          await save(name, request.code);
          await writeFile(join(output, 'progress.json'), JSON.stringify({ stage: request.label, state: 'compiling' }));
          const start = performance.now(), module = device.createShaderModule({ code: request.code });
          assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
          const pipeline = await device.createComputePipelineAsync({ layout: request.layout, compute: { module, entryPoint: request.entryPoint } });
          compiles.push({ name, entryPoint: request.entryPoint, ms: performance.now() - start, bindGroups: request.bindGroups });
          await writeFile(join(output, 'compile-completed.json'), JSON.stringify(compiles)); return pipeline;
        } });
      await controller.prepare(); assert.equal(controller.status().ready, true);
      const read = buffer(8 * 256, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const poison = buffer(new Uint16Array(128).fill(0x7e00), GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
      const fieldPoison = buffer(new Uint32Array(64 * 32 * 4).fill(0x7fc0a111), GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
      const halfWords = new Map([[0, 0], [.5, 0x3800], [1, 0x3c00], [-1, 0xbc00], [7.25, 0x4740]]);
      const half = values => new Uint16Array(values.map(value => {
        assert.ok(halfWords.has(value), 'Fixture uses only exact half constants'); return halfWords.get(value);
      }));
      const write = (binding, values) => device.queue.writeTexture({ texture: targets.get(binding) }, binding === 0 ? new Float32Array(values) : half(values),
        { bytesPerRow: binding === 0 ? 16 : 8 }, [1, 1]);
      for (const [i, receiver] of m.surface.receivers.slice(0, 3).entries()) {
        const distance = Math.hypot(...receiver.position), direction = receiver.position.map(v => v / distance);
        const current = frame.slice(); current.set(direction, 72); device.queue.writeBuffer(uniform, 0, current);
        await save('frame-' + i + '.bin', Buffer.from(current.buffer));
        write(0, [...m.surface.up, distance]); write(1, [.5, .5, .5, 0]); write(2, [1, 0, 1, -1]); write(3, [0, 0, 0, 0]);
        write(8, [0, 0, 0, 7.25]);
        encoder = device.createCommandEncoder();
        for (const [j, mode] of ['lookup', 'exact-fallback'].entries()) {
          policyMode = mode;
          encoder.copyBufferToTexture({ buffer: poison, bytesPerRow: 256 }, { texture: targets.get(9) }, [1, 1]);
          assert.equal(controller.encode({ encoder, descriptor, renderOrigin: m.surface.origin, maxDistance: 16,
            uniforms: current, geometry: geometryState, sceneGroup, indirectGroup, groupsX: 1, groupsY: 1 }), true);
          encoder.copyTextureToBuffer({ texture: targets.get(9) }, { buffer: read, offset: (i * 2 + j) * 256, bytesPerRow: 256 }, [1, 1]);
        }
        const pending = controller.status(); assert.equal(pending.busySlots, 2); status.push({ receiver: receiver.name, pending });
        device.queue.submit([encoder.finish()]); const submitted = controller.afterSubmit(encoder); encoder = null; await submitted;
        assert.equal(controller.status().busySlots, 0);
      }
      // Causal coverage control: same compiled consumer and actual producer,
      // but poison its table immediately before the consumer pass. Radius-zero
      // exact fallback must stay finite and match its unpoisoned reference.
      const rawEncoder = device.createCommandEncoder();
      encoder = Object.fromEntries(['clearBuffer', 'copyBufferToBuffer', 'copyBufferToTexture']
        .map(name => [name, rawEncoder[name].bind(rawEncoder)]));
      encoder.beginComputePass = desc => {
        if (desc?.label === 'pro-indirect-point-sky') {
          assert.ok(fieldTextures.length > 0);
          for (const texture of fieldTextures) rawEncoder.copyBufferToTexture(
            { buffer: fieldPoison, bytesPerRow: 1024 }, { texture }, [64, 32]);
        }
        return rawEncoder.beginComputePass(desc);
      };
      const coverageFrame = frame.slice(), lastReceiver = m.surface.receivers[2];
      const lastDistance = Math.hypot(...lastReceiver.position);
      coverageFrame.set(lastReceiver.position.map(v => v / lastDistance), 72);
      for (const [j, mode] of ['lookup', 'exact-fallback'].entries()) {
        policyMode = mode;
        rawEncoder.copyBufferToTexture({ buffer: poison, bytesPerRow: 256 }, { texture: targets.get(9) }, [1, 1]);
        assert.equal(controller.encode({ encoder, descriptor, renderOrigin: m.surface.origin, maxDistance: 16,
          uniforms: coverageFrame, geometry: geometryState, sceneGroup, indirectGroup, groupsX: 1, groupsY: 1 }), true);
        rawEncoder.copyTextureToBuffer({ texture: targets.get(9) }, { buffer: read, offset: (6 + j) * 256, bytesPerRow: 256 }, [1, 1]);
      }
      device.queue.submit([rawEncoder.finish()]); const coverageDone = controller.afterSubmit(encoder); encoder = null; await coverageDone;
      await read.mapAsync(GPUMapMode.READ); let bytes;
      try { bytes = Buffer.from(read.getMappedRange().slice(0)); } finally { read.unmap(); }
      await save('output.bin', bytes); await save('domain-packets.json', JSON.stringify(packets));
      for (let i = 0; i < 3; i++) {
        const values = [0, 1].map(j => Array.from({ length: 4 }, (_, c) => decodeHalf(bytes.readUInt16LE((i * 2 + j) * 256 + c * 2))));
        assert.ok(values.flat().every(Number.isFinite)); assert.equal(values[0][3], 7.25); assert.equal(values[1][3], 7.25);
        const energy = values[1].slice(0, 3).reduce((a, v) => a + Math.abs(v), 0);
        const delta = values[1].slice(0, 3).reduce((a, v, c) => a + Math.abs(v - values[0][c]), 0);
        records.push({ receiver: m.surface.receivers[i].name, lookup: values[0], exact: values[1], energy, delta,
          relativeL1: energy > 0 ? delta / energy : null });
      }
      const coverage = Object.fromEntries(['lookup', 'exact'].map((name, j) => [name,
        Array.from({ length: 4 }, (_, c) => decodeHalf(bytes.readUInt16LE((6 + j) * 256 + c * 2)))]));
      const summary = summarizePointSkyController(records, coverage);
      const end = controller.status(); await controller.dispose(); const retired = controller.status(); controller = null;
      assert.equal(retired.resourceSlots, 0); assert.equal(retired.producer.geometryEntries, 0);
      assert.equal(await device.popErrorScope(), null); scoped = false; assert.deepEqual(errors, []);
      return { executionPassed: true, ...summary, coverage: { ...coverage,
        lookup: coverage.lookup.map(v => Number.isNaN(v) ? 'NaN' : v) }, errors, compiles, records, status, end, retired,
        scope: 'Actual full indirectMain consumer + staged controller/producer, coherent real floor G-buffer seeds and authored props. Controlled 1px pairs only; no camera image, ordinary browser/native or frame/FPS claim. QA admission packets are not a new world policy.' };
    } finally {
      const failures = [];
      try { if (encoder) controller?.discard(encoder); } catch (error) { failures.push(error); }
      try { await device.queue.onSubmittedWorkDone(); } catch (error) {
        failures.push(error); closing = true; device.destroy(); await lost;
      }
      try { await controller?.dispose(); } catch (error) { failures.push(error); }
      try { if (scoped) await device.popErrorScope(); } catch (error) { failures.push(error); }
      for (const value of owned.reverse()) try { value.destroy(); } catch (error) { failures.push(error); }
      closing = true; device.destroy(); await lost; device.removeEventListener('uncapturederror', listener);
      if (failures.length) throw new AggregateError(failures, 'Controller diagnostic cleanup failed');
    }
  });
  assert.deepEqual(result.errors, [], 'Late device errors reject controller acceptance');
  await save('report.json', JSON.stringify({ ...result, pins }, null, 2));
  console.log(JSON.stringify({ executionPassed: result.executionPassed, compiles: result.compiles.map(c => ({ name: c.name, ms: c.ms })), records: result.records }));
  assert.equal(result.acceptancePassed, true, 'Controller accuracy/coverage acceptance failed; raw report retained');
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
