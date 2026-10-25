import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { window: {} };
vm.createContext(context);
vm.runInContext(readFileSync(new URL('../engine/render/character-shadow-backend.js', import.meta.url), 'utf8'), context);
const { resolve } = context.window.EngineCharacterShadowBackend;

test('GPU shadow updates require actor presence, including explicit URL overrides', () => {
  for (const requested of ['cpu', 'gpu']) for (const hasCharacter of [false,true]) for (const override of [null,false,true]) {
    assert.equal(resolve({ requested, hasCharacter, override }), hasCharacter && (override ?? (requested === 'gpu')));
  }
  assert.equal(resolve({ hasCharacter: true }), false);
});

test('ambiguous backend, actor capability and override are rejected', () => {
  for (const requested of [null,0,1,true,'auto','GPU']) assert.throws(() => resolve({ requested, hasCharacter: true }));
  for (const hasCharacter of [null,undefined,0,1,'true']) assert.throws(() => resolve({ requested: 'gpu', hasCharacter }));
  for (const override of [0,1,'1',{},[]]) assert.throws(() => resolve({ requested: 'gpu', hasCharacter: true, override }));
});

test('RHI receives a typed host option instead of reading a browser URL for refit policy', () => {
  const rhi = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  assert.match(rhi, /characterGpuRefit = false/);
  assert.match(rhi, /typeof characterGpuRefit !== 'boolean'/);
  assert.match(rhi, /const wantCharacterGpuRefit = characterGpuRefit/);
  assert.doesNotMatch(rhi, /get\('characterGpuRefit'\)/);
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.match(app, /characterGpuRefit: window\.EngineCharacterShadowBackend\.resolve\(/);
  assert.match(app, /hasCharacter: !rocketMission/);
  assert.match(app, /url\.searchParams\.delete\('characterGpuRefit'\)/);
});
