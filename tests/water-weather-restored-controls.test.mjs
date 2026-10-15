import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('scene weather reads all restored form values, not a separate default state', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const context = { window: {} };
  for (const file of ['engine/water/gpu-packet.js', 'engine/water/weather-controls.js']) {
    vm.runInNewContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
  }
  const values = { waterStorm: '1', waterWindSpeed: '12', waterWindAzimuth: '90' };
  context.waterWeatherApi = context.window.EngineWaterWeatherControls;
  context.document = { getElementById: id => ({ value: values[id] }) };
  const helper = app.match(/function readWaterWeatherControls\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(helper);
  vm.runInNewContext(helper, context);
  let state = context.readWaterWeatherControls();
  assert.equal(state.storm, 1);
  assert.equal(state.windSpeed, 12);
  assert.equal(state.windAzimuthDeg, 90);
  const body = context.waterWeatherApi.applyToBody({ mode: 'surface-waves' }, state);
  assert.equal(body.storm, 1);
  assert.equal(body.windSpeed, 12);
  assert.ok(Math.abs(body.windDirection.z - 1) < 1e-10);
  values.waterWindSpeed = '4';
  state = context.readWaterWeatherControls();
  assert.equal(state.windSpeed, 4);
  assert.equal(state.storm, 1);
  assert.match(app, /waterWeather = readWaterWeatherControls\(\);\s*waterBodies = authoredWaterBodies\.map/);
  assert.match(app, /input\.addEventListener\('input', \(\) => \{\s*const next = readWaterWeatherControls\(\)/);
});
