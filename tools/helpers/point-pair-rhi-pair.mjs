import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const sha = value => createHash('sha256').update(value).digest('hex');
const scope = 'QA-only original/candidate point-pair pipelines; no runtime/default or performance acceptance';
const errorOf = value => value instanceof Error ? value : Error(String(value));
function combine(error, cause) {
  const next = errorOf(cause);
  return error ? new AggregateError([error, next], `${error.message}; cleanup: ${next.message}`) : next;
}
async function scoped(device, operation) {
  device.pushErrorScope('validation');
  let value, error;
  try { value = await operation(); } catch (cause) { error = errorOf(cause); }
  try {
    const validation = await device.popErrorScope();
    if (validation) throw Error('Point-pair validation: ' + validation.message);
  } catch (cause) { error = combine(error, cause); }
  if (error) throw error;
  return value;
}

/** Explicit QA observers; canonical/original pipelines remain the default.
 * Layout handles and immutable scene resources are shared, never reconstructed.
 * The only buffer allocation is a temporary HDR readback. Capture must be called
 * AFTER the caller submits its real frame; observing pass.end is not submission.
 * snapshot returns detached JSON, with no automatic save or file-name ownership.
 */
export function createPointPairRhiPair({save, transform, entryPoints = null}) {
  assert.equal(typeof save, 'function'); assert.equal(typeof transform, 'function');
  if(entryPoints!==null){
    assert.ok(Array.isArray(entryPoints)&&entryPoints.length>0,'Nonempty entryPoints list required');
    assert.ok(Array.from(entryPoints).every(value=>typeof value==='string'&&value==='atmosphereMain'),'Only atmosphereMain selection supported');
    assert.equal(new Set(entryPoints).size,entryPoints.length,'Unique entryPoints required');
  }
  const selected=entryPoints===null?null:Object.freeze([...entryPoints]);
  const selectionMetadata=()=>selected?{selectedEntryPoints:[...selected]}:{};
  const modules = new WeakMap(), records = new Map(), groups = new WeakMap(), views = new WeakMap(), wrapped = new WeakSet();
  let device, state = 'collecting', failure = null, variant = 'canonical', hdrTarget = null, openPasses = 0, capturing = false;
  const manifest = [], captures = [];
  function fail(cause) { failure = errorOf(cause); state = 'error'; return failure; }
  function report() {
    return {scope, defaultActivated: false, state, error: failure?.message ?? null, variant, ...selectionMetadata(),
      affectedPipelines: records.size, pipelines: [...records.values()].map((r, index) => ({
        index, entryPoint: r.descriptor.compute.entryPoint, ...manifest[index], setCounts: {...r.setCounts},
      })), captures: structuredClone(captures)};
  }
  function preparing() { if (state !== 'preparing') throw failure ?? Error('Point-pair preparation interrupted'); }
  return {
    module(module, descriptor) {
      if (descriptor.label?.startsWith('qa-')) return;
      assert.equal(typeof descriptor.code, 'string', 'Actual shader source required');
      const prior = modules.get(module);
      assert.ok(!prior || prior.code === descriptor.code, 'Observed module source changed');
      modules.set(module, {...descriptor});
    },
    pipeline(pipeline, descriptor) {
      if (descriptor.label?.startsWith('qa-')) return;
      const module = modules.get(descriptor.compute?.module), code = module?.code;
      if (!code?.includes('// pointPairReliefSource:v3-v4-parent1\n') || !/\bfn\s+globalReliefField\s*\(/.test(code)) return;
      if(selected&&!selected.includes(descriptor.compute?.entryPoint))return;
      if (records.has(pipeline)) return;
      if (state !== 'collecting') throw fail(Error('Affected pipeline appeared after preparation began'));
      const compute = {...descriptor.compute};
      if (compute.constants) compute.constants = Object.freeze({...compute.constants});
      records.set(pipeline, {module, descriptor: {...descriptor, compute}, setCounts: {canonical: 0, candidate: 0}});
    },
    group(group, descriptor) {
      groups.set(group, Array.from(descriptor.entries, entry => ({...entry})));
    },
    texture(texture) {
      if (wrapped.has(texture)) return;
      const original = texture.createView.bind(texture);
      Object.defineProperty(texture, 'createView', {configurable: true, writable: true, value: (...args) => {
        const view = original(...args); views.set(view, {texture, descriptor: {...args[0]}}); return view;
      }});
      wrapped.add(texture);
    },
    async prepare(gpu) {
      assert.equal(state, 'collecting', 'Preparation already attempted; no automatic retry');
      state = 'preparing'; device = gpu;
      try {
        if(selected)for(const entry of selected)assert.ok([...records.values()].some(r=>r.descriptor.compute.entryPoint===entry),
          'Selected point-pair pipeline missing: '+entry);
        assert.ok(records.size > 0, 'No affected point-pair pipelines observed');
        for (const [index, record] of [...records.values()].entries()) {
          const original = record.descriptor;
          assert.ok(original.layout && typeof original.layout === 'object', 'Affected pipeline requires SAME explicit layout; auto is unsupported');
          const code = transform(record.module.code);
          assert.ok(typeof code === 'string' && code !== record.module.code, 'Transform must produce changed WGSL');
          const prefix = `point-pair-${index}`, row = {index, entryPoint: original.compute.entryPoint,
            label: original.label ?? null, constants: {...original.compute.constants}, layout: 'explicit-shared',
            canonicalFile: prefix + '-canonical.wgsl', candidateFile: prefix + '-candidate.wgsl',
            diagnosticsFile: prefix + '-diagnostics.json', canonicalSha256: sha(record.module.code), candidateSha256: sha(code), apiWallMs: {}};
          await save(row.canonicalFile, record.module.code); await save(row.candidateFile, code); preparing();
          record.candidate = await scoped(device, async () => {
            let start = performance.now();
            const module = device.createShaderModule({...record.module, label: `qa-point-pair-${index}`, code});
            row.apiWallMs.createShaderModule = performance.now() - start;
            start = performance.now(); const info = await module.getCompilationInfo();
            row.apiWallMs.getCompilationInfo = performance.now() - start;
            const messages = info.messages.map(m => ({type: m.type, message: m.message, lineNum: m.lineNum}));
            await save(row.diagnosticsFile, messages); preparing();
            assert.ok(!messages.some(m => m.type === 'error'), 'Candidate shader diagnostics contain errors');
            const descriptor = {...original, label: `qa-point-pair-${index}`, compute: {...original.compute, module}};
            if (descriptor.compute.constants) descriptor.compute.constants = {...descriptor.compute.constants};
            start = performance.now(); const pipeline = await device.createComputePipelineAsync(descriptor);
            row.apiWallMs.createComputePipelineAsync = performance.now() - start;
            preparing(); return pipeline;
          });
          preparing(); assert.ok(record.candidate, 'Candidate pipeline missing'); manifest.push(row);
        }
        await save('point-pair-pipelines.json', {scope, defaultActivated: false, ...selectionMetadata(), pipelines: structuredClone(manifest)});
        preparing(); state = 'ready';
      } catch (cause) {
        for (const record of records.values()) record.candidate = null;
        throw fail(cause);
      }
    },
    selectFrameVariant(value) {
      assert.equal(state, 'ready', failure?.message ?? 'Frame selection requires complete preparation');
      assert.equal(openPasses, 0, 'Cannot switch roles during an open pass');
      assert.ok(['canonical', 'candidate'].includes(value), 'Unknown point-pair role'); variant = value;
    },
    interceptEncoder(encoder) {
      return new Proxy(encoder, {get(target, key) {
        if (key === 'beginComputePass') return (...args) => {
          const pass = target.beginComputePass(...args), role = variant, atmosphere = args[0]?.label === 'pro-atmosphere';
          let targetView, ended = false; openPasses++;
          return new Proxy(pass, {get(p, name) {
            if (name === 'setPipeline') return (pipeline, ...rest) => {
              const record = records.get(pipeline);
              if (record) {
                if (state === 'error') throw failure;
                if (role === 'candidate') assert.ok(state === 'ready' && record.candidate, 'Candidate preparation incomplete');
              }
              const result = p.setPipeline(record && role === 'candidate' ? record.candidate : pipeline, ...rest);
              if (record) record.setCounts[role]++; return result;
            };
            if (name === 'setBindGroup') return (index, group, ...rest) => {
              const result = p.setBindGroup(index, group, ...rest);
              if (atmosphere && index === 1) targetView = views.get(groups.get(group)?.find(e => e.binding === 5)?.resource);
              return result;
            };
            if (name === 'end') return (...rest) => {
              const result = p.end(...rest);
              if (!ended) { ended = true; openPasses--; }
              if (atmosphere) { assert.ok(targetView, 'Observed actual atmosphere output required'); hdrTarget = {...targetView, variant: role}; }
              return result;
            };
            const value = Reflect.get(p, name, p); return typeof value === 'function' ? value.bind(p) : value;
          }});
        };
        const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
      }});
    },
    async capture(name) {
      assert.equal(state, 'ready', failure?.message ?? 'Capture requires preparation');
      assert.ok(hdrTarget && !capturing && openPasses === 0, 'Completed atmosphere pass required; captures must be serial');
      assert.equal(hdrTarget.variant, variant, 'Selected role has no current atmosphere output');
      const {texture, descriptor} = hdrTarget, role = hdrTarget.variant;
      assert.equal(texture.format, 'rgba16float'); assert.equal(texture.width, 512); assert.equal(texture.height, 320);
      assert.equal(texture.depthOrArrayLayers ?? 1, 1);
      assert.equal(descriptor.baseMipLevel ?? 0, 0); assert.equal(descriptor.baseArrayLayer ?? 0, 0);
      assert.ok(descriptor.dimension === undefined || descriptor.dimension === '2d');
      assert.ok(descriptor.format === undefined || descriptor.format === 'rgba16float');
      assert.ok(descriptor.mipLevelCount === undefined || descriptor.mipLevelCount === 1);
      assert.ok(descriptor.arrayLayerCount === undefined || descriptor.arrayLayerCount === 1);
      capturing = true; let read, result, error;
      try {
        result = await scoped(device, async () => {
          read = device.createBuffer({size: 4096 * 320, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST});
          const encoder = device.createCommandEncoder();
          encoder.copyTextureToBuffer({texture}, {buffer: read, bytesPerRow: 4096}, [512, 320]);
          device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
          const hdr = Buffer.from(read.getMappedRange().slice(0)); await save(name + '.hdr.bin', hdr);
          return {name, width: 512, height: 320, bytesPerRow: 4096, bytes: hdr.length, sha256: sha(hdr), variant: role};
        });
      } catch (cause) { error = errorOf(cause); }
      finally {
        if (read) {
          try { if (read.mapState !== 'unmapped') read.unmap(); } catch (cause) { error = combine(error, cause); }
          try { read.destroy(); } catch (cause) { error = combine(error, cause); }
        }
        capturing = false;
      }
      if (error) throw fail(error);
      captures.push(result); return {...result};
    },
    getStatus() { return {state, error: failure?.message ?? null, variant, affectedPipelines: records.size, defaultActivated: false, scope, ...selectionMetadata()}; },
    getReport() { return structuredClone(report()); },
    async snapshot() { return structuredClone(report()); },
  };
}
