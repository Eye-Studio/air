import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectSpecularResources } from '../tools/inspect-specular-resources.mjs';

test('dry Earth Specular inventory reflects all five unchanged shared stages', {
  skip: !process.env.AIR_WGSL_VALIDATE && 'Set AIR_WGSL_VALIDATE; source closure is not GPU evidence',
}, async () => {
  const report = await inspectSpecularResources(process.env.AIR_WGSL_VALIDATE);
  assert.equal(report.runtimeCapture, false);
  assert.equal(report.gpuExecuted, false);
  assert.equal(report.parameters.globalRelief, true);
  assert.equal(report.parameters.primaryWater, false);
  const expected = {
    'specular-prepare.wgsl': ['0:0', '1:0', '1:1', '1:2', '1:3', '1:4', '2:0', '2:1'],
    'specular-expand.wgsl': ['0:0', '0:1', '0:2', '0:3', '0:5', '0:6', '0:7', '0:8', '0:9',
      '0:11', '0:12', '0:13', '0:14', '0:15', '0:16', '0:17', '0:18', '1:0', '2:0', '2:1'],
    'specular-lighting.wgsl': ['0:0', '0:1', '0:6', '0:7', '0:16', '0:18', '1:0', '2:0', '2:1'],
    'specular-solar-lighting.wgsl': ['0:0', '0:1', '0:2', '0:4', '0:6', '0:7', '0:16', '0:17',
      '0:18', '1:0', '2:0', '2:1'],
    'specular-compose.wgsl': ['0:0', '0:17', '1:0', '1:1', '1:2', '1:3', '1:4', '1:8', '1:9', '2:0', '2:1'],
  };
  assert.deepEqual(report.modules.map(m => m.file).sort(), Object.keys(expected).sort());
  for (const module of report.modules) {
    assert.match(module.sourceSha256, /^[0-9a-f]{64}$/);
    assert.ok(module.sourceBytes > 1000);
    assert.equal(module.entryPoints.length, 1);
    const entry = module.entryPoints[0];
    assert.equal(entry.name, 'specularMain');
    assert.equal(entry.stage, 'compute');
    assert.deepEqual(entry.resources.map(r => `${r.group}:${r.binding}`), expected[module.file]);
  }
  const expand = report.modules.find(m => m.file === 'specular-expand.wgsl').entryPoints[0];
  const hit = expand.resources.find(r => r.group === 1 && r.binding === 0);
  assert.deepEqual(hit.usage, { read: false, write: false, query: true, atomic: false });
  const sampler = expand.resources.find(r => r.name === 'groundSampler');
  assert.equal(sampler.usage.read, true);
});
