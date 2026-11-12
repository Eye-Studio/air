import { createExposureMeterWGSL, decodeExposureMeter } from '../shaders/webgpu/exposure-meter.mjs';

/** Low-rate, unexposed HDR metering. One mapping at a time, never awaited by a frame. */
export function createExposureMeter(device, { now = () => performance.now(), onError = () => {} } = {}) {
  let closed = false, preparation = null, pipeline = null, output = null, readback = null;
  let mapping = null, encoded = null, group = null, source = null, latest = null, failure = null;
  let nextTime = 0, sequence = 0, generation = 0, encodedGeneration = 0, encodedAt = 0;
  function fail(error) { if (!closed && !failure) { failure = error; onError(error); } }
  function prepare() {
    if (preparation || closed || failure) return;
    preparation = (async () => {
      const layout = device.createBindGroupLayout({ entries: [
        { binding:0, visibility:GPUShaderStage.COMPUTE, texture:{ sampleType:'unfilterable-float' } },
        { binding:1, visibility:GPUShaderStage.COMPUTE, buffer:{ type:'storage' } },
      ] });
      const built = await device.createComputePipelineAsync({ label:'HDR exposure meter',
        layout:device.createPipelineLayout({ bindGroupLayouts:[layout] }),
        compute:{ module:device.createShaderModule({ code:createExposureMeterWGSL({rejectBlackTail:true,classifyDarkEmpty:true}) }), entryPoint:'meter' } });
      if (closed) return;
      output = device.createBuffer({ size:32, usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      readback = device.createBuffer({ size:32, usage:GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      pipeline = built;
    })().catch(fail);
  }
  return Object.freeze({
    getSnapshot: () => latest,
    invalidate() { latest = null; generation++; nextTime = 0; },
    encode(encoder, view, enabled) {
      if (closed || !enabled || failure) return false;
      prepare();
      if (!pipeline || mapping || encoded || now() < nextTime) return false;
      if (source !== view) {
        group = device.createBindGroup({ layout:pipeline.getBindGroupLayout(0), entries:[
          { binding:0, resource:view }, { binding:1, resource:{ buffer:output } },
        ] }); source = view;
      }
      const pass = encoder.beginComputePass({ label:'exposure-meter-256-samples' });
      pass.setPipeline(pipeline); pass.setBindGroup(0,group); pass.dispatchWorkgroups(2,2); pass.end();
      encoder.copyBufferToBuffer(output,0,readback,0,32);
      encoded = encoder; encodedGeneration = generation; encodedAt = now(); return true;
    },
    abort(encoder) { if (encoded === encoder) encoded = null; },
    afterSubmit(encoder) {
      if (!encoded || encoded !== encoder || closed) return;
      const sampledGeneration = encodedGeneration;
      const sampledAt = encodedAt;
      encoded = null; nextTime = now() + 200;
      mapping = readback.mapAsync(GPUMapMode.READ).then(() => {
        try {
          if (closed || sampledGeneration !== generation) return;
          const value = decodeExposureMeter(new Float32Array(readback.getMappedRange()),{classifyDarkEmpty:true});
          if (value) latest = Object.freeze({ ...value, sampledAt, measuredAt:now(), sequence:++sequence });
        } finally { readback.unmap(); }
      }).catch(fail).finally(() => { mapping = null; });
    },
    async dispose() {
      closed = true; encoded = null; latest = null;
      await preparation; await mapping;
      output?.destroy(); readback?.destroy(); source = null; group = null;
    },
  });
}
