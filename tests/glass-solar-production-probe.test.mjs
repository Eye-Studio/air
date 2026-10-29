import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { buildGlassSolarProductionProbe } from '../tools/glass-solar-production-probe.mjs';
const fixture = await buildGlassSolarProductionProbe();

test('probe captures actual RHI production modules, explicit layouts and authored world capacity', () => {
  assert.deepEqual(fixture.modules.map(m => m.id), ['baseline', 'visibility', 'solar']);
  assert.equal(fixture.params.maxSpheres, 32);
  assert.equal(fixture.params.globalRelief, true);
  assert.equal(fixture.params.primaryWater, false);
  for (const module of fixture.modules) {
    assert.equal(module.sha256, createHash('sha256').update(module.code).digest('hex'));
    assert.equal(module.bytes, Buffer.byteLength(module.code));
    assert.equal(module.entryPoint, 'glassMain');
    assert.equal(module.layouts.length, 3);
    assert.equal(module.layouts[0].entries.length, 19);
    assert.equal(module.layouts[2].entries[0].buffer.type, 'storage');
    assert.equal(module.layouts[2].entries[1].buffer.hasDynamicOffset, true);
    assert.doesNotMatch(module.code, /FixtureUniforms|fixtureSettings|stub-fixture/);
    assert.match(module.code, /intersectGlobalReliefDistance/);
  }
  assert.match(fixture.modules[0].code, /fn directionalShadow/);
  assert.match(fixture.modules[1].code, /fn directionalShadow/);
  assert.doesNotMatch(fixture.modules[1].code, /fn opticalDepthToSun/);
  assert.doesNotMatch(fixture.modules[2].code, /fn directionalShadow/);
  assert.match(fixture.modules[2].code, /fn opticalDepthToSun/);
  assert.ok(fixture.requiredLimits.maxStorageBuffersPerShaderStage > 0);
  assert.ok(fixture.requiredLimits.maxStorageTexturesPerShaderStage <= 8);
});

test('all three real modules validate in Naga', { skip: !process.env.AIR_WGSL_VALIDATOR }, () => {
  for (const module of fixture.modules) {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: module.code, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, `${module.id}: ${result.stderr || result.stdout}`);
  }
});
