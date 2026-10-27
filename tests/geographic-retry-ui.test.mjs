import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const begin = source.indexOf('let terrainRetryInProgress = false;');
const end = source.indexOf('function updateTerrainDebugHud()', begin);
assert.ok(begin >= 0 && end > begin);

test('geographic retry is available for Orbit imagery failures, localized and disabled during IO', () => {
  let hidden = true;
  const button = { classList: { toggle(name, value) { assert.equal(name, 'hidden'); hidden = value; } } };
  const scope = vm.createContext({
    document: { getElementById: () => button }, ACTIVE_SCENE: 'orbit',
    planetImagery: { stats: () => ({ failedWindows: 1, pending: false }) },
    terrainStream: null, planetReliefStream: null, planetCameraRelief: null, terrainActivation: {},
    window: { EngineSettingsLocale: { getLanguage: () => 'ru', translate: key => `localized:${key}` } },
  });
  vm.runInContext(source.slice(begin, end), scope);
  vm.runInContext('updateTerrainRetryButton()', scope);
  assert.equal(hidden, false); assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'localized:Retry geographic data');
  scope.planetImagery = { stats: () => ({ sourceUnavailable: true, pending: true }) };
  vm.runInContext('updateTerrainRetryButton()', scope);
  assert.equal(hidden, false); assert.equal(button.disabled, true);
  scope.planetImagery = { stats: () => ({ sourceUnavailable: false }) };
  vm.runInContext('updateTerrainRetryButton()', scope); assert.equal(hidden, true);
  scope.planetCameraRelief = { stats: () => ({ error: 'point source unavailable' }) };
  vm.runInContext('updateTerrainRetryButton()', scope); assert.equal(hidden, false);
  scope.ACTIVE_SCENE = 'lab-room';
  vm.runInContext('updateTerrainRetryButton()', scope); assert.equal(hidden, true);
});
