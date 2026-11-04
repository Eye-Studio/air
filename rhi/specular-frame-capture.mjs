import { createResourceSnapshot, planResourceSnapshot } from './gpu-resource-snapshot.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
function validate(manifest, transport, resources, sampler) {
  if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.stages) || !manifest.stages.length
    || manifest.recordStride !== transport?.plan?.recordStride) throw Error('Compiled Specular manifest/stride required');
  if (manifest.stages.length !== transport.schedule.length) throw Error('Compiled Specular schedule mismatch');
  const available = new Set(resources.map(r => r.id));
  if (available.size !== resources.length || !available.has('group1:9') || sampler?.id !== 'group0:2') throw Error('Capture resource identity mismatch');
  available.add(sampler.id);
  for (const [index, stage] of manifest.stages.entries()) {
    const scheduled = transport.schedule[index];
    if (!stage.code || !stage.entryPoint || stage.id !== scheduled.id
      || Boolean(stage.readonly) !== Boolean(scheduled.readonly) || stage.workgroupsZ !== scheduled.depth
      || !Array.isArray(stage.bindGroups) || stage.bindGroups.length !== 3) throw Error('Compiled Specular stage mismatch');
    for (const [group, descriptor] of stage.bindGroups.entries()) for (const entry of descriptor.entries) {
      if (!available.has(`group${group}:${entry.binding}`)) throw Error(`Missing capture binding ${group}:${entry.binding}`);
    }
  }
}

function createSnapshotBatch({ device, resources, maxBytes }) {
  const limit = Math.min(maxBytes, device.limits.maxBufferSize), groups = [];
  let group = [];
  for (const resource of resources) {
    if (planResourceSnapshot([resource], { maxBytes }).size > limit) throw Error('One capture resource exceeds device readback limit');
    if (group.length && planResourceSnapshot([...group, resource], { maxBytes }).size > limit) {
      groups.push(group); group = [];
    }
    group.push(resource);
  }
  if (group.length) groups.push(group);
  const owners = groups.map(resources => createResourceSnapshot({ device, resources, maxBytes: limit }));
  let state = 'planned';
  return {
    get state() { return state; },
    encode(encoder) {
      try { for (const owner of owners) owner.encode(encoder); state = 'encoded'; }
      catch (error) { state = 'failed'; for (const owner of owners) void owner.close(); throw error; }
    },
    async submitted() {
      state = 'mapping';
      const results = await Promise.allSettled(owners.map(owner => owner.submitted()));
      const failed = results.find(result => result.status === 'rejected');
      if (failed) { state = 'failed'; throw failed.reason; }
      state = 'complete'; return results.flatMap(result => result.value);
    },
    async close() { await Promise.allSettled(owners.map(owner => owner.close())); },
  };
}

/** Explicit one-request mono capture; no GPU work before request/boundary. */
export function createSpecularFrameCapture({ device, maxBytes = 512 * 1024 * 1024,
  createSnapshot = createSnapshotBatch, planSnapshot = planResourceSnapshot }) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 1024 * 1024 * 1024) throw Error('Specular capture budget must be 1..1024 MiB');
  let state = 'idle', error = null, closed = false, current = null;
  function popValidation(job) {
    if (job.scopeOpen) { job.scopeOpen = false; job.validation = device.popErrorScope(); }
    return job.validation;
  }
  const settleFailure = (job, reason) => {
    error = String(reason?.message ?? reason); state = closed ? 'closed' : 'error';
    if (!job.settled) { job.settled = true; job.reject(reason); }
  };
  async function retire(job) {
    await Promise.allSettled([job.pre?.close(), job.post?.close(), popValidation(job)]);
    if (current === job) current = null;
  }
  return Object.freeze({
    get requested() { return state === 'requested'; },
    getStatus() { return Object.freeze({ state, error }); },
    request() {
      if (closed) return Promise.reject(Error('Specular capture closed'));
      if (current) return current.settled ? Promise.reject(Error('Specular capture retirement pending')) : current.promise;
      let resolve, reject;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
      promise.catch(() => {}); // Caller may attach after the synchronous render returns.
      current = { promise, resolve, reject, encoder: null, settled: false, cancelled: false };
      state = 'requested'; error = null;
      return promise;
    },
    before({ encoder, manifest, transport, bindings, frame }) {
      if (state !== 'requested' || !current) return false;
      const job = current;
      try {
        if (!encoder || !Number.isSafeInteger(frame?.serial) || frame.serial < 1
          || !Number.isSafeInteger(frame.viewWidth) || frame.viewWidth < 1
          || !Number.isSafeInteger(frame.viewHeight) || frame.viewHeight < 1
          || frame.viewWidth !== frame.targetWidth || frame.viewHeight !== frame.targetHeight
          || transport.plan.width !== frame.viewWidth || transport.plan.height !== frame.viewHeight
          || frame.viewOffsetX !== 0 || bindings.viewSlot !== frame.viewSlot) throw Error('Capture requires one full-target mono view');
        const resources = [...bindings.resources, ...transport.resources];
        validate(manifest, transport, resources, bindings.sampler);
        const output = resources.find(r => r.id === 'group1:9');
        const inputs = resources.filter(r => r !== output);
        const pre = planSnapshot(inputs, { maxBytes });
        const post = planSnapshot([output], { maxBytes });
        if (pre.size + post.size > maxBytes) throw Error(`Combined Specular capture budget exceeded: ${pre.size + post.size} bytes required`);
        job.encoder = encoder;
        job.metadata = { schemaVersion: 1, kind: 'single-frame-specular-capture', frame: clone(frame),
          targetGeneration: bindings.targetGeneration, manifest: clone(manifest),
          sampler: { id: bindings.sampler.id, descriptor: clone(bindings.sampler.descriptor) },
          views: resources.filter(r => r.kind === 'texture').map(r => ({ id: r.id, descriptor: clone(r.viewDescriptor ?? {}) })),
          transport: { plan: clone(transport.plan), schedule: clone(transport.schedule), passGrouping: transport.passGrouping } };
        job.transport = transport;
        job.output = output;
        job.pre = createSnapshot({ device, resources: inputs, maxBytes });
        device.pushErrorScope('validation'); job.scopeOpen = true;
        job.pre.encode(encoder);
        state = 'encoding';
        return true;
      } catch (reason) {
        const recorded = job.pre && job.pre.state !== 'planned';
        settleFailure(job, reason); void retire(job);
        if (recorded) throw reason;
        return false;
      }
    },
    after({ encoder, transport }) {
      if (state !== 'encoding' || !current) return;
      const job = current;
      try {
        if (job.encoder !== encoder || job.transport !== transport) throw Error('Specular capture encoder/schedule identity changed');
        job.post = createSnapshot({ device, resources: [job.output], maxBytes });
        job.post.encode(encoder); state = 'encoded';
      } catch (reason) { settleFailure(job, reason); void retire(job); throw reason; }
    },
    submitted(encoder) {
      const job = current;
      if (!job) return Promise.resolve();
      if (state === 'mapping') return job.encoder === encoder ? job.completion : Promise.resolve();
      if (state === 'requested') {
        settleFailure(job, Error('Submitted frame contained no eligible Specular pass'));
        return retire(job);
      }
      if (job.encoder !== encoder || state !== 'encoded') {
        const reason = Error('Specular capture submission identity/order mismatch');
        settleFailure(job, reason); return retire(job);
      }
      state = 'mapping';
      const validation = popValidation(job);
      job.completion = (async () => {
        try {
          // Both maps must settle before either owner can be retired.
          const results = await Promise.allSettled([job.pre.submitted(), job.post.submitted(), validation]);
          const failed = results.find(result => result.status === 'rejected');
          if (failed) throw failed.reason;
          if (results[2].value) throw Error('Specular capture GPU validation: ' + results[2].value.message);
          if (closed || job.cancelled) throw job.cancelReason ?? Error('Specular capture retired during mapping');
          const result = { ...job.metadata, validationErrors: [], inputs: results[0].value, output: results[1].value };
          job.settled = true; state = 'complete'; job.resolve(result);
          return result;
        } catch (reason) { settleFailure(job, reason); throw reason; }
        finally { await retire(job); }
      })();
      job.completion.catch(() => {});
      return job.completion;
    },
    cancel(reason = Error('Specular capture cancelled'), encoder = null) {
      const job = current;
      if (!job || (encoder && job.encoder && encoder !== job.encoder)) return;
      job.cancelled = true; job.cancelReason = reason;
      if (state === 'requested') { settleFailure(job, reason); void retire(job); }
      // Recorded copies stay alive through real submission and mapping.
    },
    async abort(encoder, reason = Error('Specular capture frame aborted')) {
      const job = current;
      if (!job || (job.encoder && encoder !== null && job.encoder !== encoder)) return;
      job.cancelled = true;
      if (job.completion) { await Promise.allSettled([job.completion]); return; }
      settleFailure(job, reason); await retire(job);
    },
    async close() {
      closed = true;
      const job = current;
      if (job) {
        job.cancelled = true;
        if (job.completion) await Promise.allSettled([job.completion]);
        else { settleFailure(job, Error('Specular capture closed')); await retire(job); }
      }
      state = 'closed';
    },
  });
}
