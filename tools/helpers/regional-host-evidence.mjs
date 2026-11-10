import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import vm from 'node:vm';

export async function verifyRegionalHostEvidence({ sourceRoot, window, captured, contracts }) {
  const reconstructed = {};
  for (const path of ['rhi/webgpu-pro-pipelines.js', 'rhi/webgpu-glass-transport.js', 'rhi/glass-transport-plan.js']) {
    const source = await readFile(join(sourceRoot, path));
    const value = captured(path);
    if (value) assert.deepEqual(value, source, 'Selected RHI source: ' + path);
    else {
      // The first selected capture emitted contracts but omitted this source.
      // Keep the revision reconstruction distinct from actual captured bytes.
      assert.equal(path, 'rhi/webgpu-pro-pipelines.js');
      reconstructed['reconstructed-host/' + path] = source;
    }
  }
  const context = { window };
  vm.runInNewContext(await readFile(join(sourceRoot, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), context);
  assert.deepEqual(contracts,
    JSON.parse(JSON.stringify(context.window.EngineWebGPUProPipelines.getProResourceContracts())),
    'Captured binding contracts must match selected host');
  return reconstructed;
}
