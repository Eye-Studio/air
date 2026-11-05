import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const html = readFileSync(new URL('./pipeline-cpu-compile.html', import.meta.url), 'utf8');
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

async function run(mode) {
  const elements = { '#run': {}, '#report': {} };
  let destroyed = false, creates = 0, clock = 0;
  const device = {
    lost: new Promise(() => {}), addEventListener() {}, pushErrorScope() {},
    async popErrorScope() { if (mode === 'scope') throw Error('scope failed'); return null; },
    createBindGroupLayout() { return {}; }, createPipelineLayout() { return {}; },
    createShaderModule() { return { async getCompilationInfo() { return { messages: mode === 'shader' ? [{ type: 'error', message: 'shader failed' }] : [] }; } }; },
    async createComputePipelineAsync() { creates++; if (mode === 'pipeline') throw Error('pipeline failed'); return {}; },
    destroy() { destroyed = true; },
  };
  const fixture = { schema: 1, stageId: 'specularSolarLighting', sourceSha256: '00'.repeat(32), bindGroups: [], entryPoint: 'specularMain' };
  vm.runInNewContext(script, { document: { querySelector: id => elements[id] }, TextDecoder,
    crypto: { subtle: { digest: async () => new ArrayBuffer(32) } },
    performance: { now: () => clock += 10 },
    navigator: { gpu: { requestAdapter: async () => ({ info: {}, limits: {}, requestDevice: async () => device }) } },
    fetch: async name => ({ ok: true, json: async () => fixture, arrayBuffer: async () => new ArrayBuffer(4) }) });
  await elements['#run'].onclick();
  return { report: JSON.parse(elements['#report'].textContent), destroyed, creates };
}
test('compile page retires device after success and all compiler/cleanup failures', async () => {
  for (const mode of ['normal', 'shader', 'pipeline', 'scope']) {
    const { report, destroyed, creates } = await run(mode);
    assert.equal(report.state, 'complete'); assert.equal(report.retired, true); assert.equal(destroyed, true);
    assert.equal(report.ok, mode === 'normal'); assert.equal(creates, mode === 'shader' ? 0 : 1);
    if (mode !== 'normal') assert.ok(report.errors.length);
  }
  assert.doesNotMatch(script, /dispatchWorkgroups|\.queue\.submit|requestAnimationFrame/);
});
