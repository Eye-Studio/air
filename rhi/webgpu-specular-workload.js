(function () {
  const names = Object.freeze(['pixels', 'specular', 'applied', 'inactive',
    'primaryCharacter', 'primaryBody', 'primarySphere', 'primaryOther',
    'sky', 'geometry', 'secondaryCharacter', 'secondaryBody', 'secondarySphere', 'secondaryOther',
    'unshaded', 'emissive', 'mirror', 'glossy', 'rough',
    'skyFromCharacter', 'skyFromBody', 'skyFromSphere', 'skyFromOther', 'invalid']);
  function buildSource(graph) {
    if (graph?.manifest?.bytesPerPixel !== 384 || graph.manifest.recordType !== 'SpecularCompactPixel'
      || graph.manifest.primaryWater !== false || !graph.manifest.tileABI) throw Error('Dry compact Specular graph required');
    const source = graph.files['specular-prepare.wgsl'];
    const structs = ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf', 'SpecularCompactPixel']
      .map(name => { const found = source.match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`));
        if (!found) throw Error('Specular workload ABI missing ' + name); return found[0]; }).join('\n');
    return `${structs}
struct Tile { origin:vec2u, extent:vec2u }
@group(0) @binding(0) var<storage,read> records:array<SpecularCompactPixel>;
@group(0) @binding(1) var<storage,read_write> counts:array<atomic<u32>,24>;
@group(0) @binding(2) var<uniform> tile:Tile;
fn kind(hit:Hit)->u32 {
  if(hit.isCharacter>.5){return 0u;} if(hit.isGravityBody>.5){return 1u;}
  if(hit.sphereId>=0.0){return 2u;} return 3u;
}
@compute @workgroup_size(64)
fn workloadMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=tile.extent.x*tile.extent.y || i>=arrayLength(&records)){return;}
  atomicAdd(&counts[0],1u);
  if(!(records[i].isSpecular>.5)){return;} atomicAdd(&counts[1],1u);
  if(!(records[i].base.applyReflection>.5)){atomicAdd(&counts[3],1u);return;}
  atomicAdd(&counts[2],1u);
  let primary=records[i].base.primaryHit; let p=kind(primary);
  atomicAdd(&counts[4u+p],1u);
  if(primary.roughness<=.02){atomicAdd(&counts[16],1u);}
  else if(primary.roughness<.5){atomicAdd(&counts[17],1u);}else{atomicAdd(&counts[18],1u);}
  let hit=records[i].leaf.hit;
  if(!(abs(hit.t)<1e30)){atomicAdd(&counts[23],1u);return;}
  if(hit.t<0.0){atomicAdd(&counts[8],1u);atomicAdd(&counts[19u+p],1u);return;}
  atomicAdd(&counts[9],1u);atomicAdd(&counts[10u+kind(hit)],1u);
  if(!(records[i].leaf.useShaded>.5)){atomicAdd(&counts[14],1u);}
  if(hit.emission>0.0){atomicAdd(&counts[15],1u);}
}`;
  }
  function decode(values, expectedPixels) {
    if (values.length !== names.length) throw Error('Workload counter size mismatch');
    const result = Object.fromEntries(names.map((name, i) => [name, values[i]]));
    const sum = keys => keys.reduce((s, key) => s + result[key], 0);
    if (result.pixels !== expectedPixels || result.applied + result.inactive !== result.specular
      || result.specular > result.pixels || result.sky + result.geometry + result.invalid !== result.applied
      || sum(names.slice(4, 8)) !== result.applied || sum(names.slice(10, 14)) !== result.geometry
      || sum(names.slice(16, 19)) !== result.applied || sum(names.slice(19, 23)) !== result.sky
      || result.invalid) throw Error('Invalid workload counter coverage');
    return result;
  }
  async function create({ device, source }) {
    const module = device.createShaderModule({ label: 'specular-workload-read-only', code: source });
    const info = await module.getCompilationInfo();
    if (info.messages.some(m => m.type === 'error')) throw Error(JSON.stringify(info.messages));
    const layout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
    ] });
    const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      compute: { module, entryPoint: 'workloadMain' } });
    const bytes = names.length * 4;
    const counts = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    let read;
    try { read = device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); }
    catch (error) { counts.destroy(); throw error; }
    let closed = false, request = null, currentEncoder = null, mapJob = null, closeJob = null;
    let metadata = null, tiles = 0, encoded = false, timer = null;
    const clearTimer = () => { if (timer !== null) clearTimeout(timer); timer = null; };
    function reject(error) { clearTimer(); const old = request; request = null; old?.reject(error); }
    function abort(error = Error('Workload capture aborted')) {
      reject(error); currentEncoder = null; encoded = false;
      if (mapJob) read.unmap();
    }
    return Object.freeze({
      isArmed: () => !closed && request !== null && currentEncoder === null && !mapJob,
      isBusy: () => !!request || !!mapJob,
      request() {
        if (closed || request || mapJob) return Promise.reject(Error('Workload capture unavailable or busy'));
        return new Promise((resolve, rejectFn) => {
          request = { resolve, reject: rejectFn };
          timer = setTimeout(() => abort(Error('No eligible frame for workload capture')), 10000);
        });
      },
      begin(encoder, meta) {
        if (closed || !request || currentEncoder || mapJob) throw Error('Workload capture not armed');
        clearTimer(); currentEncoder = encoder; metadata = meta; tiles = 0; encoded = false;
        encoder.clearBuffer(counts);
        return data => {
          if (closed || data.encoder !== currentEncoder || data.recordStride !== 384 || data.slot !== meta.viewSlot) throw Error('Workload tile owner mismatch');
          const group = device.createBindGroup({ layout, entries: [
            { binding: 0, resource: { buffer: data.scratch } }, { binding: 1, resource: { buffer: counts } },
            { binding: 2, resource: { buffer: data.parameters, size: 16 } },
          ] });
          const pass = encoder.beginComputePass({ label: 'diagnostic-specular-workload-not-a-cost-sample' });
          try { pass.setPipeline(pipeline); pass.setBindGroup(0, group, [data.parameterOffset]);
            pass.dispatchWorkgroups(Math.ceil(data.tile.width * data.tile.height / 64)); }
          finally { pass.end(); }
          tiles++;
        };
      },
      finish(encoder) {
        if (encoder !== currentEncoder) return;
        if (!tiles) { abort(Error('No Specular tiles observed')); return; }
        encoder.copyBufferToBuffer(counts, 0, read, 0, bytes); encoded = true;
      },
      afterSubmit(encoder) {
        if (encoder !== currentEncoder || !encoded) return;
        currentEncoder = null; encoded = false;
        const meta = metadata, tileCount = tiles;
        mapJob = Promise.resolve().then(() => {
          if (closed || !request) throw Error('Workload owner closed or capture aborted before readback');
          return read.mapAsync(GPUMapMode.READ);
        }).then(() => {
          const values = new Uint32Array(read.getMappedRange()).slice();
          const counters = decode(values, meta.width * meta.height);
          clearTimer(); const old = request; request = null;
          old?.resolve({ counters, tiles: tileCount, metadata: meta,
            scope: 'Read-only secondary caller counts; diagnostic pass is NOT a frame-time measurement' });
        }).catch(error => reject(error)).finally(() => { read.unmap(); clearTimer(); mapJob = null; });
        timer = setTimeout(() => { reject(Error('Workload readback deadline')); read.unmap(); }, 10000);
      },
      abort,
      close() {
        if (closeJob) return closeJob;
        closed = true; abort(Error('Workload owner closed')); read.unmap();
        closeJob = Promise.resolve(mapJob).catch(() => {}).then(() => { counts.destroy(); read.destroy(); });
        return closeJob;
      },
    });
  }
  window.EngineSpecularWorkload = Object.freeze({ names, buildSource, decode, create });
})();
