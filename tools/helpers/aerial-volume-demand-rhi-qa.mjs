import assert from 'node:assert/strict';
import { buildAerialVolumeDemand } from '../../shaders/webgpu/aerial-volume-demand.mjs';
import { createAerialVolumeLayout } from '../../engine/render/aerial-volume-layout.mjs';
import { createAerialVolumeDemandOwner } from '../../rhi/webgpu-aerial-volume-demand.mjs';

/** Headless-only adapter. Await the extra demand pipeline before publishing its producer. */
export function createAerialVolumeDemandRhiQa({ config, maxBytes }) {
  const layout = createAerialVolumeLayout({ ...config, width: 1, height: 1,
    maxTextureDimension3D: 2048, maxBytes: 64 * 1024 ** 2 });
  const normalized = Object.freeze({ tilePixels: config.tilePixels, depthSegments: layout.depthSegments,
    farDistance: layout.farDistance, depthScale: layout.depthScale });
  assert.ok(Number.isSafeInteger(maxBytes) && maxBytes > 0);
  const modules = new WeakMap(), layouts = new WeakMap(), extras = new WeakMap(), graphs = new Map();
  let installed = false, builds = 0, adaptations = 0, owners = 0, encodes = 0, demandPipelines = 0;
  return Object.freeze({
    install(window) {
      assert.equal(installed, false);
      const oldField = window.EngineAerialField, oldOwner = window.EngineWebGPUAerialField;
      assert.equal(typeof oldField?.build, 'function'); assert.equal(typeof oldOwner?.create, 'function');
      const scope = Object.create(window);
      Object.defineProperty(scope, 'EngineAerialField', { value: oldField });
      window.EngineAerialField = Object.freeze({ ...oldField, build(source) {
        const graph = buildAerialVolumeDemand(scope, source, normalized);
        const selector = scope.EngineWgslModuleSelector;
        const entry = selector.functionRange(graph.producer, 'aerialVolumeMain');
        const producer = graph.producer.slice(0, entry.start)
          + entry.text.replace('fn aerialVolumeMain(', 'fn aerialFieldMain(') + graph.producer.slice(entry.end);
        const code = selector.selectStageModuleSource(producer, 'aerialFieldMain');
        graphs.set(code, selector.selectStageModuleSource(graph.demand, 'aerialDemandMain'));
        builds++; return Object.freeze({ ...graph, producer });
      } });
      window.EngineWebGPUAerialField = Object.freeze({ ...oldOwner, create({ device }) {
        const owner = createAerialVolumeDemandOwner({ device, maxBytes }); owners++;
        return Object.freeze({ encode(options) {
          const extra = extras.get(options.runtime.producer);
          assert.ok(extra, 'Demand pipeline must be prepared with this producer');
          const result = owner.encode({ ...options, runtime: { ...options.runtime, ...extra, volumeConfig: normalized } });
          encodes++; return result;
        }, dispose() { owner.dispose(); } });
      } });
      installed = true;
    },
    adaptBindGroupLayoutDescriptor(desc) {
      assert.equal(installed, true);
      const entries = Array.from(desc.entries ?? []);
      const target = entries.find(e => e.binding === 10 && e.storageTexture?.format === 'rgba32float');
      if (!target) return desc;
      const ids = entries.map(e => e.binding).sort((a, b) => a - b).join(',');
      assert.ok(['0,2,10', '0,1,2,3,5,9,10'].includes(ids), 'Unexpected field layout');
      const producer = ids === '0,2,10';
      for (const entry of entries) {
        assert.equal(entry.visibility, 4); assert.ok(entry.storageTexture);
        assert.equal(entry.storageTexture.viewDimension ?? '2d', '2d');
        assert.equal(entry.storageTexture.format, [0, 10].includes(entry.binding) ? 'rgba32float' : 'rgba16float');
        assert.equal(entry.storageTexture.access, entry.binding === 10 ? producer ? 'write-only' : 'read-only'
          : entry.binding === 5 ? 'write-only' : 'read-only');
      }
      adaptations++;
      const result = entries.filter(e => !producer || e.binding === 10).map(e => ({ ...e,
        storageTexture: { ...e.storageTexture, ...(e.binding === 10 ? { viewDimension: '3d' } : {}) } }));
      if (producer) result.push({ binding: 11, visibility: 4,
        storageTexture: { format: 'r32uint', access: 'read-only', viewDimension: '2d' } });
      return { ...desc, entries: result };
    },
    noteModule(module, desc) { if (graphs.has(desc.code)) modules.set(module, graphs.get(desc.code)); },
    notePipelineLayout(layout, desc) { layouts.set(layout, desc); },
    async createPipeline(device, desc) {
      if (desc.compute.entryPoint !== 'aerialFieldMain') return device.createComputePipelineAsync(desc);
      const code = modules.get(desc.compute.module), parent = layouts.get(desc.layout);
      assert.ok(code && parent?.bindGroupLayouts.length === 2, 'Authenticated producer module/layout required');
      const demandLayout = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: 4, storageTexture: { format: 'rgba32float', access: 'read-only', viewDimension: '2d' } },
        { binding: 11, visibility: 4, storageTexture: { format: 'r32uint', access: 'write-only', viewDimension: '2d' } },
      ] });
      const module = device.createShaderModule({ code, label: 'aerial-volume-demand' });
      const info = await module.getCompilationInfo();
      assert.deepEqual(info.messages.filter(m => m.type === 'error').map(m => m.message), []);
      const demand = await device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [parent.bindGroupLayouts[0], demandLayout] }),
        compute: { module, entryPoint: 'aerialDemandMain' },
      });
      const producer = await device.createComputePipelineAsync(desc);
      extras.set(producer, Object.freeze({ demand, demandLayout })); demandPipelines++;
      return producer;
    },
    receipt: () => Object.freeze({ qaOnly: true, defaultActivated: false, demandCulling: true,
      installCount: Number(installed), buildCount: builds, layoutAdaptationCount: adaptations,
      ownerCount: owners, encodeCount: encodes, demandCount: encodes, producerCount: encodes,
      resolveCount: encodes, demandPipelineCount: demandPipelines, config: normalized }),
  });
}
