import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
test('cost protocol rejects malformed flags and comparison overlap before file or GPU work', () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('AIR_')));
  const base = { AIR_ROCKET_AERIAL_RGB_COST: '1', AIR_ROCKET_NEAR_GROUND: '1', AIR_ROCKET_UI_LIGHTING: '1',
    AIR_ROCKET_CAMERA_RESIDENCY: '1', AIR_ROCKET_VIEW_SWEEP: '1', AIR_ROCKET_SUN_SWEEP: '1' };
  for (const flags of [{ AIR_ROCKET_AERIAL_RGB_COST: 'yes' }, { AIR_ROCKET_AERIAL_RGB_COST: '1' },
    { ...base, AIR_ROCKET_AERIAL_RGB_COMPARE: '1' }, { ...base, AIR_ROCKET_ATMOSPHERE_BUDGET: '1' },
    { AIR_ROCKET_AERIAL_POST_COST_HDR: '1' }, { ...base, AIR_ROCKET_AERIAL_POST_COST_HDR: 'yes' },
    { AIR_ROCKET_AERIAL_ELIGIBILITY: '1' }, { ...base, AIR_ROCKET_AERIAL_ELIGIBILITY: '1' },
    { ...base, AIR_ROCKET_AERIAL_ELIGIBILITY: 'yes' }, { AIR_ROCKET_AERIAL_VOLUME: 'yes' },
    { AIR_ROCKET_AERIAL_VOLUME: '1' }, { ...base, AIR_ROCKET_AERIAL_VOLUME: '1' },
    { AIR_ROCKET_AERIAL_VOLUME_DEMAND: 'yes' }, { AIR_ROCKET_AERIAL_VOLUME_DEMAND: '1' },
    { ...base, AIR_ROCKET_AERIAL_VOLUME: '1', AIR_ROCKET_AERIAL_VOLUME_DEMAND: '1' },
    { AIR_ROCKET_AERIAL_REUSE_DIAGNOSTIC:'yes' },{ AIR_ROCKET_AERIAL_REUSE_DIAGNOSTIC:'1' },
    { ...base,AIR_ROCKET_AERIAL_VOLUME:'1',AIR_ROCKET_AERIAL_VOLUME_DEMAND:'1',AIR_ROCKET_AERIAL_REUSE_DIAGNOSTIC:'1' }]) {
    const result = spawnSync(process.execPath, ['tools/rocket-rhi-frame-gpu.mjs', 'missing-dawn', 'unused-output', 'missing-source', 'https://localhost:4173', 'child'],
      { env: { ...env, ...flags }, encoding: 'utf8', timeout: 15000, windowsHide: true });
    assert.equal(result.status, 1); assert.match(result.stderr, /AssertionError/);
  }
});
