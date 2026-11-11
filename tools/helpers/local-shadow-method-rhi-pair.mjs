import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha = source => createHash('sha256').update(source).digest('hex');
const scope = 'QA-only same-RHI pipeline swap; not runtime activation or performance acceptance';

// Match EngineLocalShadowMethod.classify, including its two distinct 2.5 edges.
function classify(method) {
  assert.ok(typeof method === 'number' && Number.isFinite(method) && method >= 0 && method <= 3,
    'Local shadow method requires a finite number in [0, 3]');
  const value = Math.fround(method);
  return {value, key: `${value < .5 ? 'hard' : value < 2.5 ? 'sampled4' : 'analytic'}/${value > 2.5 ? 'analytic' : value > 1.5 ? 'sampled3' : 'single'}`};
}
const asError = error => error instanceof Error ? error : Error(String(error));

/** Swaps ONLY affected compute pipelines on the caller's existing RHI/resources.
 * prepareDescriptor may asynchronously extend the layout, not compute inputs.
 * bindCandidate must synchronously bind existing resources; caller aborts on error.
 */
export function createLocalShadowMethodRhiPair({save, specialize, prepareDescriptor, bindCandidate, reuseEquivalentSource = false}) {
  assert.equal(typeof save, 'function'); assert.equal(typeof specialize, 'function');
  assert.ok(prepareDescriptor === undefined || typeof prepareDescriptor === 'function', 'prepareDescriptor must be a function');
  assert.ok(bindCandidate === undefined || typeof bindCandidate === 'function', 'bindCandidate must be a function');
  assert.equal(typeof reuseEquivalentSource, 'boolean', 'reuseEquivalentSource must be boolean');
  assert.ok(!reuseEquivalentSource || prepareDescriptor === undefined && bindCandidate === undefined,
    'Equivalent source reuse disallows descriptor/binding hooks');
  const modules = new WeakMap(), records = new Map(), internalDescriptors = new WeakSet();
  let state = 'collecting', failure = null, selected = null, available = new Map(), mapping = [];
  const status = () => ({scope, defaultActivated: false, state, error: failure?.message ?? null,
    affectedPipelines: records.size, methods: [...available.values()], selected: selected ? {...selected} : null,
    ...(reuseEquivalentSource ? {reuseEquivalentSource: true} : {})});
  return {
    module(module, descriptor) {
      assert.equal(typeof descriptor.code, 'string', 'Actual shader source required');
      const previous = modules.get(module);
      if (previous) assert.equal(previous.code, descriptor.code, 'Shader module source changed');
      modules.set(module, {...descriptor});
    },
    pipeline(pipeline, descriptor) {
      if (internalDescriptors.has(descriptor)) return;
      if (!['directMain', 'specularMain'].includes(descriptor.compute?.entryPoint)) return;
      const module = modules.get(descriptor.compute.module);
      assert.ok(module, 'Actual affected-entry shader provenance required');
      if (!/\bfn\s+shadeLocalInternal\s*\(/.test(module.code)) return;
      if (records.has(pipeline)) return;
      if (state !== 'collecting') {
        failure = Error('Affected pipeline appeared after preparation began'); state = 'error'; throw failure;
      }
      const compute = {...descriptor.compute};
      if (compute.constants) compute.constants = Object.freeze({...compute.constants});
      records.set(pipeline, {module, descriptor: {...descriptor, compute}, alternatives: new Map()});
    },
    async prepare(device, methods = [3, 0, 2, 2.5]) {
      assert.equal(state, 'collecting', 'Preparation already attempted; no automatic retry');
      state = 'preparing';
      try {
        assert.ok(records.size > 0, 'No affected local-light pipelines recorded');
        assert.ok(Array.isArray(methods) && methods.length > 0, 'Methods required');
        available = new Map();
        for (const method of methods) { const choice = classify(method); if (!available.has(choice.key)) available.set(choice.key, choice.value); }
        const result = [];
        if (reuseEquivalentSource) for (const record of records.values()) {
          assert.ok(record.descriptor.layout && typeof record.descriptor.layout === 'object',
            'Equivalent source reuse requires an explicit pipeline layout');
        }
        for (const [index, record] of [...records.values()].entries()) {
          // Never share across original records, even with identical code/layout.
          const equivalent = new Map();
          const prefix = `local-shadow-pair-${index}`, referenceFile = `${prefix}-reference.wgsl`;
          await save(referenceFile, record.module.code);
          const row = {index, entryPoint: record.descriptor.compute.entryPoint,
            constants: {...record.descriptor.compute.constants},
            referenceFile, referenceSha256: sha(record.module.code), alternatives: []};
          for (const [bucket, method] of available) {
            const code = specialize(record.module.code, method, row.entryPoint);
            assert.equal(typeof code, 'string', 'Specializer must return WGSL source');
            const sourceFile = `${prefix}-method-${method}.wgsl`, diagnosticsFile = `${prefix}-method-${method}-diagnostics.json`;
            await save(sourceFile, code);
            const reused = reuseEquivalentSource ? equivalent.get(code) : null;
            if (reused) {
              await save(diagnosticsFile, structuredClone(reused.messages));
              assert.equal(state, 'preparing', 'Affected pipeline collection changed during preparation');
              record.alternatives.set(bucket, reused.pipeline);
              row.alternatives.push({method, bucket, sourceFile, diagnosticsFile, sha256: sha(code), reusedFromMethod: reused.method});
              continue;
            }
            device.pushErrorScope('validation');
            let error = null, pipeline, messages;
            try {
              const module = device.createShaderModule({...record.module, code});
              messages = (await module.getCompilationInfo()).messages.map(m => ({type: m.type, message: m.message, lineNum: m.lineNum}));
              await save(diagnosticsFile, messages);
              assert.ok(!messages.some(m => m.type === 'error'), 'Specialized shader diagnostics contain errors');
              let descriptor = {...record.descriptor, compute: {...record.descriptor.compute, module}};
              if (prepareDescriptor) {
                // Layout handles remain shared; mutable compute metadata must not
                // expose the original pipeline snapshot to a preparation hook.
                if (descriptor.compute.constants) descriptor.compute.constants = {...descriptor.compute.constants};
                descriptor = await prepareDescriptor({device, descriptor, recordIndex: index, method, code});
                assert.ok(descriptor && typeof descriptor === 'object', 'prepareDescriptor must return a descriptor');
                assert.equal(descriptor.compute?.module, module, 'prepareDescriptor changed generated module');
                assert.equal(descriptor.compute.entryPoint, record.descriptor.compute.entryPoint, 'prepareDescriptor changed entry point');
                assert.deepEqual(descriptor.compute.constants, record.descriptor.compute.constants, 'prepareDescriptor changed constants');
              }
              internalDescriptors.add(descriptor);
              pipeline = await device.createComputePipelineAsync(descriptor);
            } catch (cause) { error = asError(cause); }
            finally {
              try {
                const validation = await device.popErrorScope();
                if (validation) throw Error(`Local shadow validation: ${validation.message}`);
              } catch (cause) {
                const cleanup = asError(cause);
                error = error ? new AggregateError([error, cleanup], `${error.message}; error scope cleanup: ${cleanup.message}`) : cleanup;
              }
            }
            if (error) throw error;
            assert.equal(state, 'preparing', 'Affected pipeline collection changed during preparation');
            if (reuseEquivalentSource) equivalent.set(code, {pipeline, messages: structuredClone(messages), method});
            record.alternatives.set(bucket, pipeline);
            row.alternatives.push({method, bucket, sourceFile, diagnosticsFile, sha256: sha(code),
              ...(reuseEquivalentSource ? {reusedFromMethod: null} : {})});
          }
          result.push(row);
        }
        await save('local-shadow-pair-pipelines.json', {scope, defaultActivated: false, pipelines: result,
          ...(reuseEquivalentSource ? {reuseEquivalentSource: true} : {})});
        assert.equal(state, 'preparing'); mapping = result; state = 'ready';
      } catch (cause) { failure = asError(cause); state = 'error'; throw failure; }
    },
    selectFrameVariant(variant, method) {
      assert.equal(state, 'ready', 'Frame selection requires successful preparation');
      assert.ok(['reference', 'candidate'].includes(variant), 'Unknown frame variant');
      const choice = classify(method);
      assert.ok(available.has(choice.key), `Method bucket not prepared: ${choice.key}`);
      selected = {variant, method: choice.value, bucket: choice.key};
    },
    interceptEncoder(encoder) {
      return new Proxy(encoder, {get(target, key) {
        if (key === 'beginComputePass') return (...args) => {
          const pass = target.beginComputePass(...args);
          return new Proxy(pass, {get(p, name) {
            if (name === 'setPipeline') return (pipeline, ...rest) => {
              const originalPipeline = pipeline;
              const record = records.get(pipeline);
              let candidate = false;
              if (record) {
                assert.notEqual(state, 'error', failure?.message);
                if (selected?.variant === 'candidate') {
                  assert.equal(state, 'ready');
                  pipeline = record.alternatives.get(selected.bucket);
                  assert.ok(pipeline, 'Missing prepared local-shadow pipeline');
                  candidate = true;
                }
              }
              const result = p.setPipeline(pipeline, ...rest);
              if (candidate && bindCandidate) {
                try {
                  const bound = bindCandidate({pass: p, pipeline, originalPipeline});
                  assert.ok(!bound || typeof bound.then !== 'function', 'bindCandidate must be synchronous');
                } catch (cause) { failure = asError(cause); state = 'error'; throw failure; }
              }
              return result;
            };
            const value = Reflect.get(p, name, p); return typeof value === 'function' ? value.bind(p) : value;
          }});
        };
        const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
      }});
    },
    getStatus() { return Object.freeze(status()); },
    getReport() { return {...status(), pipelines: structuredClone(mapping)}; },
  };
}
