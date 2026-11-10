import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { verifyRegionalHostEvidence } from '../tools/helpers/regional-host-evidence.mjs';

test('selected RHI reconstruction rejects independently rehashed host or contract substitutions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'air-regional-host-'));
  try {
    const sources = {
      'rhi/webgpu-pro-pipelines.js': 'window.EngineWebGPUProPipelines={getProResourceContracts:()=>({sceneLayout:[{binding:18}]})};',
      'rhi/webgpu-glass-transport.js': '// glass host\n',
      'rhi/glass-transport-plan.js': '// transport plan\n',
    };
    await mkdir(join(root, 'rhi'));
    for (const [path, source] of Object.entries(sources)) await writeFile(join(root, path), source);
    const captured = Object.fromEntries(Object.entries(sources).map(([path, text]) => [path, Buffer.from(text)]));
    const contracts = { sceneLayout: [{ binding: 18 }] };
    const verify = (values = captured, layout = contracts) => verifyRegionalHostEvidence({
      sourceRoot: root, window: {}, captured: path => values[path], contracts: layout,
    });
    assert.deepEqual(await verify(), {});
    for (const path of Object.keys(sources)) {
      await assert.rejects(verify({ ...captured, [path]: Buffer.from('// substituted\n') }), /Selected RHI source/);
    }
    await assert.rejects(verify(captured, { sceneLayout: [{ binding: 17 }] }), /Captured binding contracts/);
    const oldCapture = { ...captured }; delete oldCapture['rhi/webgpu-pro-pipelines.js'];
    const reconstructed = await verify(oldCapture);
    assert.deepEqual(Object.keys(reconstructed), ['reconstructed-host/rhi/webgpu-pro-pipelines.js']);
    assert.deepEqual(reconstructed['reconstructed-host/rhi/webgpu-pro-pipelines.js'], captured['rhi/webgpu-pro-pipelines.js']);
    delete oldCapture['rhi/glass-transport-plan.js'];
    await assert.rejects(verify(oldCapture));
  } finally { await rm(root, { recursive: true, force: true }); }
});
