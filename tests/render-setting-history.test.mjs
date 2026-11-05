import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const helper = source.slice(source.indexOf('function listenScene('), source.indexOf('let sceneFrameRequest = null;'));
const registrations = [...source.matchAll(/listenRenderSetting\((\w+), '(change|input)', \(\) => \{[\s\S]*?\n\}\);/g)];
const handlers = registrations.map(r => r[0]).join('\n');

function environment() {
  const context = { sceneClosed: false, sceneLifetime: new AbortController(), forceResetAccumulation: false,
    lastRayCamState: { stale: true }, enableReflections: true, enableSmartReflections: true,
    reflectionBlurMethod: 0, enableReflectionShadows: true, lightColor: {}, atmosphereColor: {} };
  for (const [_, name] of registrations) {
    context[name] = new EventTarget(); context[name].checked = false; context[name].value = 'none';
  }
  vm.createContext(context);
  vm.runInContext(helper + '\n' + handlers, context);
  return context;
}

test('each reflection setting mutates state and invalidates a real scene frame in both directions', () => {
  for (const [element, state] of [['enableReflectionsCheckbox', 'enableReflections'],
    ['enableSmartReflectionsCheckbox', 'enableSmartReflections'], ['enableReflectionShadowsCheckbox', 'enableReflectionShadows']]) {
    const c = environment();
    for (const value of [false, true]) {
      c.forceResetAccumulation = false; c.lastRayCamState = { stale: true };
      c[element].checked = value; c[element].dispatchEvent(new Event('change'));
      assert.equal(c[state], value);
      assert.equal(c.forceResetAccumulation, true);
      assert.equal(c.lastRayCamState, null);
    }
  }
  const c = environment();
  for (const [value, expected] of [['noise', 1], ['poisson', 2], ['none', 0]]) {
    c.forceResetAccumulation = false; c.lastRayCamState = { stale: true };
    c.reflectionBlurMethodSelect.value = value; c.reflectionBlurMethodSelect.dispatchEvent(new Event('change'));
    assert.equal(c.reflectionBlurMethod, expected);
    assert.equal(c.forceResetAccumulation, true); assert.equal(c.lastRayCamState, null);
  }
  // This existing scheduler condition is the real-frame gate, not an interpolation hint.
  assert.match(source, /const resetAccumulation = forceResetAccumulation;/);
  assert.match(source, /const shouldRenderRayFrame = resetAccumulation \|\| resetMotionBlur/);
});

test('radiance and post changes share the cut without routing unrelated physics or input events', () => {
  const c = environment();
  for (const [_, name, type] of registrations) {
    c.forceResetAccumulation = false; c.lastRayCamState = { stale: true };
    c[name].value = '150'; c[name].checked = true; c[name].dispatchEvent(new Event(type));
    assert.equal(c.forceResetAccumulation, true, name); assert.equal(c.lastRayCamState, null, name);
  }
  const bound = new Set(registrations.map(r => r[1]));
  for (const name of ['reflectionMaxDistSlider', 'enableSunCheckbox', 'atmosphereDensitySlider',
    'ambientMethodSelect', 'motionBlurSlider', 'computePostSelect', 'computeSharpnessSlider', 'proceduralMipFilteringCheckbox']) {
    assert.equal(bound.has(name), true, name);
  }
  for (const name of ['physicsBackendSelect', 'objBounceSlider', 'floorBounceSlider', 'canvas']) assert.equal(bound.has(name), false, name);
});

test('setting cut reaches post reset and forces a real render rather than an interpolated frame', () => {
  const c = environment(); c.enableReflectionsCheckbox.dispatchEvent(new Event('change'));
  c.temporalAccumActive = true; c.wasTemporalAccumActive = true;
  c.frameGenActive = true; c.lastRayFrameTimeMs = 1000; c.timeMs = 1001; c.rayFrameIntervalMs = 100;
  const statement = label => {
    const start = source.indexOf('  const ' + label + ' =');
    assert.ok(start > 0); return source.slice(start, source.indexOf(';', start) + 1);
  };
  const result = vm.runInContext(`(() => {
    ${statement('motionCutRequested')}
    ${statement('resetAccumulation')}
    ${statement('resetMotionBlur')}
    ${statement('shouldRenderRayFrame')}
    return { resetMotionBlur, shouldRenderRayFrame };
  })()`, c);
  assert.equal(result.resetMotionBlur, true); assert.equal(result.shouldRenderRayFrame, true);
  const host = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  assert.match(host, /postUniformData\[9\] = frame.resetMotionBlur \? 1 : 0;/);
  const post = readFileSync(new URL('../shaders/webgpu/post.js', import.meta.url), 'utf8');
  assert.match(post, /post.resetAccum < 0.5 && alpha < 0.999/);
});

test('render listeners retain scene abort, closed-scene and event receiver semantics', () => {
  const c = environment();
  c.sceneLifetime.abort();
  c.forceResetAccumulation = false; c.lastRayCamState = { stale: true };
  c.enableReflectionsCheckbox.dispatchEvent(new Event('change'));
  assert.equal(c.forceResetAccumulation, false); assert.equal(c.enableReflections, true);
  const closed = environment(); closed.sceneClosed = true;
  vm.runInContext("listenRenderSetting(enableReflectionsCheckbox, 'other', () => { enableReflections = false; });", closed);
  closed.enableReflectionsCheckbox.dispatchEvent(new Event('other'));
  assert.equal(closed.enableReflections, true);
  const fresh = environment();
  vm.runInContext("listenRenderSetting(enableReflectionsCheckbox, 'other', function (event) { receivedThis = this; receivedEvent = event; });", fresh);
  const event = new Event('other'); fresh.enableReflectionsCheckbox.dispatchEvent(event);
  assert.equal(fresh.receivedThis, fresh.enableReflectionsCheckbox); assert.equal(fresh.receivedEvent, event);
});
