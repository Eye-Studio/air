import {createHash} from 'node:crypto';
const sha = code => createHash('sha256').update(code).digest('hex');
const object = value => value !== null && typeof value === 'object';
const requireValue = (ok, message) => { if (!ok) throw Error(message); };
const bind = (target, key) => {
  const value = Reflect.get(target, key, target);
  return typeof value === 'function' ? value.bind(target) : value;
};

/** QA-only exact same-RHI pairing, not runtime activation or GPU acceptance.
 * select() is the caller's assertion that it is BETWEEN frames. Each encoder
 * snapshots its role; selecting cannot change an already intercepted encoder.
 * Canonical drops the entire producer descriptor, including timestampWrites.
 * Only external full-frame bookends qualify timing; suppressed producer per-pass
 * timestamp slots are unwritten and MUST NOT be resolved/interpreted as timing.
 */
export function createPrimarySkyViewRhiPair({save} = {}) {
  requireValue(typeof save === 'function', 'Source/receipt save callback required');
  const modules = new WeakMap(), candidates = new Map(), producers = new Set(), encoders = new WeakMap();
  const internal = new WeakSet();
  let installed, sources, state = 'collecting', role = 'candidate', failure = null, activePasses = 0;
  const compilation = [];
  const statistics = {suppressedProducer:0, swappedConsumer:0, actualProducer:0};
  const summary = () => ({
    scope:'QA-only exact same-view combined Sun visibility/transmittance group3 pair',
    state, role, error:failure === null ? null : String(failure?.message ?? failure).slice(0,512),
    sources:sources ? Object.fromEntries(Object.entries(sources).map(([name, code]) =>
      [name,{file:`primary-sky-view-pair-${name}.wgsl`,sha256:sha(code),bytes:Buffer.byteLength(code)}])) : null,
    candidatePipelines:candidates.size, producerPipelines:producers.size,
    compilation:compilation.map(row => ({...row,messages:row.messages.map(m=>({...m}))})),
    statistics:{...statistics},
    timing:{compileWait:'API wall wait only; not isolated compiler CPU, GPU time or cold-cache evidence',
      fullFrameBookends:'External full-frame timestamp bookends remain admissible',
      suppressedProducerPerPassTimestamps:'INADMISSIBLE: no pass or timestamp writes are encoded; slots are unwritten'},
    callerContract:'Select only between frames; preserve all scene/view data and ordinary RHI submission ordering.',
  });
  return {
    install(window) {
      requireValue(!installed && state === 'collecting', 'Install once before preparation');
      const api = window?.EnginePrimarySkyView;
      requireValue(api && typeof api.split === 'function', 'Primary sky view split API required');
      const original = api.split;
      function wrapped(source, ...args) {
        requireValue(state === 'collecting', 'Sky source appeared after preparation began');
        requireValue(typeof source === 'string' && source.length > 0, 'Exact original DirectPrepare required');
        if (sources) requireValue(source === sources.canonical, 'Distinct DirectPrepare source in isolated pair');
        const result = Reflect.apply(original, this, [source,...args]);
        requireValue(typeof result?.consumer === 'string' && typeof result?.producer === 'string'
          && result.consumer.length > 0 && result.producer.length > 0 && result.consumer !== source,
        'Distinct consumer and producer WGSL required');
        const captured = {canonical:source,candidate:result.consumer,producer:result.producer};
        if (sources) requireValue(Object.keys(captured).every(k=>captured[k] === sources[k]), 'Split source drift');
        sources = captured;
        return result;
      }
      const wrapperAPI = Object.freeze({...api, split:wrapped});
      window.EnginePrimarySkyView = wrapperAPI;
      installed = {window, originalAPI:api, wrapperAPI};
    },
    module(module, desc) {
      requireValue(object(module) && typeof desc?.code === 'string', 'Actual module source required');
      const previous = modules.get(module);
      requireValue(previous === undefined || previous === desc.code, 'Module source identity drift');
      modules.set(module, desc.code);
    },
    pipeline(pipeline, desc) {
      if (internal.has(desc)) return;
      const entry = desc?.compute?.entryPoint;
      if (entry !== 'directMain' && entry !== 'primarySkyViewPrepareMain') return;
      const code = modules.get(desc.compute.module);
      if (entry === 'primarySkyViewPrepareMain') {
        requireValue(sources && code === sources.producer, 'Actual producer source provenance required');
        if (producers.has(pipeline)) return;
        requireValue(state === 'collecting' && object(pipeline), 'Late producer pipeline');
        requireValue(producers.size < 8, 'Bounded producer pipeline capture exceeded');
        producers.add(pipeline); return;
      }
      if (!sources || code !== sources.candidate) {
        requireValue(!code?.includes('primarySkyViewState'), 'Candidate consumer source drift');
        return; // Includes our exact ORIGINAL canonical compile, never recapture it.
      }
      if (candidates.has(pipeline)) return;
      requireValue(state === 'collecting' && object(pipeline), 'Late candidate pipeline');
      requireValue(object(desc.layout), 'Candidate explicit four-group pipeline layout required');
      requireValue(candidates.size < 8, 'Bounded candidate pipeline capture exceeded');
      const compute = {...desc.compute};
      if (compute.constants) compute.constants = {...compute.constants};
      candidates.set(pipeline, {desc:{...desc,compute},canonical:null});
    },
    async prepare(device) {
      requireValue(state === 'collecting', 'Preparation attempted already; no automatic retry');
      state = 'preparing';
      try {
        requireValue(sources && candidates.size > 0 && producers.size > 0, 'Captured candidate and producer required');
        requireValue(typeof device?.createShaderModule === 'function'
          && typeof device.createComputePipelineAsync === 'function'
          && typeof device.pushErrorScope === 'function' && typeof device.popErrorScope === 'function',
        'GPU compilation and validation scope API required');
        for (const [name,code] of Object.entries(sources)) await save(`primary-sky-view-pair-${name}.wgsl`, code);
        for (const [index, record] of [...candidates.values()].entries()) {
          const row = {index,entryPoint:'directMain',compileWaitMs:0,messages:[],validationError:null};
          compilation.push(row);
          let error = null, canonical;
          const start = performance.now();
          device.pushErrorScope('validation');
          try {
            const module = device.createShaderModule({label:'qa-primary-sky-view-canonical',code:sources.canonical});
            const info = await module.getCompilationInfo();
            row.messages = info.messages.slice(0,64).map(m=>({type:String(m.type),
              message:String(m.message).slice(0,1024),lineNum:m.lineNum ?? null}));
            requireValue(!info.messages.some(m=>m.type === 'error'), 'Canonical shader compilation errors');
            const desc = {...record.desc,label:'qa-primary-sky-view-canonical',
              compute:{...record.desc.compute,module}};
            internal.add(desc);
            canonical = await device.createComputePipelineAsync(desc);
          } catch (reason) { error = reason; }
          try {
            const validation = await device.popErrorScope();
            if (validation) {
              row.validationError = String(validation.message ?? validation).slice(0,1024);
              const reason = Error(row.validationError);
              error = error === null ? reason : new AggregateError([error,reason], 'Canonical compilation and validation failed');
            }
          } catch (reason) { error = error === null ? reason : new AggregateError([error,reason], 'Canonical validation scope failed'); }
          row.compileWaitMs = performance.now() - start;
          if (error !== null) throw error;
          record.canonical = canonical;
        }
        state = 'ready';
        await save('primary-sky-view-pair-compilation.json', summary());
      } catch (error) {
        state = 'error'; failure = error;
        try { await save('primary-sky-view-pair-compilation.json', summary()); }
        catch (saveError) { throw new AggregateError([error,saveError], 'Pair preparation and receipt saving failed'); }
        throw error;
      }
    },
    select(value) {
      requireValue(state === 'ready' && activePasses === 0, 'Prepared pair and between-frame selection required');
      requireValue(value === 'canonical' || value === 'candidate', 'Invalid primary sky view pair role');
      role = value;
    },
    interceptEncoder(encoder) {
      requireValue(object(encoder) && typeof encoder.beginComputePass === 'function', 'Command encoder required');
      if (encoders.has(encoder)) return encoders.get(encoder);
      const selected = role;
      requireValue(selected !== 'canonical' || state === 'ready', 'Canonical comparison not prepared');
      const proxy = new Proxy(encoder,{get(target,key) {
        if (key !== 'beginComputePass') return bind(target,key);
        return desc => {
          const producerLabel = /^Primary sky view prepare /.test(desc?.label ?? '');
          if (producerLabel) {
            if (selected === 'canonical') {
              let pipelineSet = false, dispatched = false, ended = false;
              activePasses++;
              const open = () => requireValue(!ended, 'Suppressed producer pass ended');
              return {
                setPipeline(pipeline) {
                  open(); requireValue(producers.has(pipeline), 'Suppression requires the exact captured producer pipeline');
                  pipelineSet = true;
                },
                setBindGroup(){open();},
                dispatchWorkgroups(x,y,z) {
                  open(); requireValue(pipelineSet && !dispatched && x === 1 && y === 1 && z === 1,
                    'Suppressed producer requires exactly one dispatchWorkgroups(1,1,1)');
                  dispatched = true;
                },
                dispatchWorkgroupsIndirect(){open();throw Error('Indirect suppressed producer dispatch forbidden');},
                pushDebugGroup(){open();},popDebugGroup(){open();},insertDebugMarker(){open();},
                end() {
                  open(); ended = true; activePasses--;
                  requireValue(pipelineSet && dispatched, 'Incomplete suppressed producer pass');
                  statistics.suppressedProducer++;
                },
              };
            }
          }
          const pass = target.beginComputePass(desc); let ended = false, countedProducer = false; activePasses++;
          return new Proxy(pass,{get(p,method) {
            if (method === 'setPipeline') return pipeline => {
              if (producerLabel && selected === 'candidate' && producers.has(pipeline) && !countedProducer) {
                statistics.actualProducer++; countedProducer = true;
              }
              const record = candidates.get(pipeline);
              if (selected === 'canonical' && record) {
                requireValue(record.canonical, 'Canonical pipeline unavailable');
                statistics.swappedConsumer++; p.setPipeline(record.canonical);
              } else p.setPipeline(pipeline);
            };
            if (method === 'end') return () => {
              try { return p.end(); } finally { if (!ended) { ended=true; activePasses--; } }
            };
            return bind(p,method);
          }});
        };
      }});
      encoders.set(encoder,proxy); return proxy;
    },
    async receipt() { return summary(); },
    restore() {
      if (installed && installed.window.EnginePrimarySkyView === installed.wrapperAPI)
        installed.window.EnginePrimarySkyView = installed.originalAPI;
      installed = null;
    },
  };
}
