import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('./mobile-gpu-probe.mjs', import.meta.url), 'utf8');
function harness({ secure = true, gpu = true, adapter = true, pipelineError = false, validationError = false } = {}) {
  const calls = [];
  const handlers = {};
  const elements = Object.fromEntries(['run', 'status', 'report', 'output'].map(id => [id, {}]));
  elements.run.addEventListener = (name, fn) => { handlers[name] = fn; };
  const context = { configure() { calls.push('configure'); }, unconfigure() { calls.push('unconfigure'); },
    getCurrentTexture() { return { createView() { return {}; } }; } };
  elements.output.getContext = () => context;
  const device = {
    addEventListener() {}, pushErrorScope() {},
    popErrorScope: async () => validationError ? { message: 'validation rejected' } : null,
    createShaderModule() { return {}; },
    async createRenderPipelineAsync() {
      calls.push('pipeline');
      if (pipelineError) throw new Error('pipeline rejected');
      return {};
    },
    createCommandEncoder() { return {
      beginRenderPass() { return { setPipeline() {}, draw() { calls.push('draw'); }, end() {} }; },
      finish() { return {}; },
    }; },
    queue: { submit() { calls.push('submit'); }, async onSubmittedWorkDone() { calls.push('done'); } },
    destroy() { calls.push('destroy'); },
  };
  vm.runInNewContext(source, {
    document: { querySelector: selector => elements[selector.slice(1)] },
    isSecureContext: secure, navigator: { userAgent: 'mock-not-device-evidence', gpu: gpu ? {
      async requestAdapter() { calls.push('adapter'); return adapter ? {
        features: new Set(), limits: { maxStorageBuffersPerShaderStage: 8 },
        requestDevice: async () => device,
      } : null; }, getPreferredCanvasFormat: () => 'bgra8unorm',
    } : undefined },
    performance: { now: () => 1 },
    addEventListener: (event, fn) => { handlers[event] = fn; },
  });
  return { calls, elements, handlers, run: () => handlers.click(),
    result: () => JSON.parse(elements.report.textContent) };
}

test('probe is demand-started, submits once and releases its owned device on exit', async () => {
  const h = harness();
  assert.deepEqual(h.calls, []);
  await h.run();
  assert.equal(h.result().submitted, true);
  assert.equal(h.result().gameAccepted, false);
  assert.equal(h.calls.filter(c => c === 'submit').length, 1);
  assert.equal(h.calls.includes('destroy'), false);
  h.handlers.pagehide();
  assert.deepEqual(h.calls.slice(-2), ['unconfigure', 'destroy']);
});

for (const [name, options, error] of [
  ['insecure origin', { secure: false }, /Secure HTTPS/],
  ['missing WebGPU', { gpu: false }, /WebGPU/],
  ['missing adapter', { adapter: false }, /No WebGPU adapter/],
  ['pipeline failure', { pipelineError: true }, /pipeline rejected/],
  ['validation failure', { validationError: true }, /validation rejected/],
]) {
  test(`probe reports ${name} without claiming game support`, async () => {
    const h = harness(options);
    await h.run();
    assert.match(h.result().error, error);
    assert.equal(h.result().gameAccepted, false);
    assert.equal(h.elements.run.disabled, false);
    if (options.pipelineError || options.validationError) assert.equal(h.calls.at(-1), 'destroy');
  });
}
