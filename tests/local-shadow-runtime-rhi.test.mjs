import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createAdaptiveAerial} from '../rhi/adaptive-aerial.mjs';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const begin = source.slice(source.indexOf('      beginFrame(nextFrame)'), source.indexOf('      drawView(view)'));
const draw = source.slice(source.indexOf('      drawView(view)'), source.indexOf('        const viewWidth = Math.max')) + '\n},';
function host({method = 0} = {}) {
  const events = [], uploads = [], state = {active: method, requested: method, ready: false};
  const context = {disposed: false, encoder: null, frame: null, localShadowMethod: method,
    primaryHitDiagnostics: false, primaryWater: false, primaryTransmission: false, worldGeometry: false,
    orbitalGeometry: false, cloudTransport: false, lazyCloudTransport: true, lazyPrimaryTransmission: false,
    stochasticSampleTick: 0, nextStochasticSampleTick: n => n + 1,
    adaptiveAerialOwner: createAdaptiveAerial({prepare() {assert.fail('unexpected aerial');}, publish() {assert.fail('unexpected aerial');}}),
    needsTransmissionObservation: () => false, abortTransmissionSample() {},
    exposureMeter: {invalidate() {events.push('invalidate');}},
    proPipelines: {cloudTransport: false, publishCore: () => false, isCoreReady: () => true,
      consumeReliefPublication(real) {events.push(['relief', real]); return false;},
      requestLocalShadowMethod(value, options) {events.push(['request', value, [...options.requiredPasses]]); state.requested = value;},
      publishLocalShadowMethod(real) {events.push(['local', real]); if (real && state.ready && state.active !== state.requested) {
        state.active = state.requested; return true;
      } return false;},
      getLocalShadowStatus() {return {active: state.active};},
      setCloudTransportDemand(enabled) {events.push(['cloud-demand', enabled]);},
      publishCloudTransport() {events.push('cloud-publish'); return false;}},
    window: {EngineReflectionDemand: {needsGlossy: () => false, needsIndirect: () => false,
      needsSpecular: packet => packet.reflections === true}},
    glossyRequested: false, indirectRequested: false, specularRequested: false, forceGlossy: false, forceIndirect: false,
    ensureReflectionPasses() {events.push('reflection'); return Promise.resolve();},
    reportReflectionFailure: assert.fail, ensureCloudAtmosphere() {assert.fail('effective clouds should be off');},
    refitPublication: null, overlayViews: [], gpuTimer: null, characterPass: null, rigidPass: null,
    rocketPlumePass: null, localFogPass: null, grassPass: null, grassCover: null, staticSunPass: null, staticSunSnapshot: null,
    device: {createCommandEncoder() {events.push('encoder'); return {};}},
    targets: {state: {targetWidth: 8, targetHeight: 8}, beginFrame(packet) {events.push(['targets', packet.shadowMethod]);},
      nextViewSlot: () => uploads.length},
    viewCameraBasis: {}, uniformData: [], uniformBuffers: [{}, {}], sceneTextures: {},
    writeWebGPUUniforms({frame, buffer}) {uploads.push({value: frame.shadowMethod, buffer});},
  };
  vm.runInNewContext(`this.api = ({${begin}${draw}});`, context);
  return {context, events, uploads, state, api: context.api};
}
const packet = extra => ({gravityBodyRadius: 0, orbitalGeometry: false, shadowMethod: 2,
  skipSceneRender: false, frameAlpha: .2, resetMotionBlur: false, ...extra});

test('opt-in clones input and keeps both stereo uploads on the active bucket while pending', () => {
  const h = host(), requested = Object.freeze(packet({reflections: true, cloudLayer: Object.freeze({enabled: true})}));
  h.api.beginFrame(requested);
  assert.notEqual(h.context.frame, requested);
  assert.equal(requested.shadowMethod, 2); assert.equal(requested.cloudLayer.enabled, true);
  assert.equal(requested.frameAlpha, .2); assert.equal(h.context.frame.shadowMethod, 0);
  assert.equal(h.context.frame.cloudLayer.enabled, false);
  assert.deepEqual(h.events[0], ['request', 2, ['specular']]);
  h.api.drawView({});
  h.state.ready = true;
  h.api.drawView({});
  assert.deepEqual(h.uploads.map(row => row.value), [0, 0]);
  assert.notEqual(h.uploads[0].buffer, h.uploads[1].buffer);
  assert.equal(h.state.active, 0, 'readiness between views must not publish');
  assert.throws(() => h.api.beginFrame(requested), /previous frame unfinished/);
});

test('cloud/relief publication precedes local publication; real publication resets history before encoder', () => {
  const h = host(); h.state.ready = true;
  const input = Object.freeze(packet()); h.api.beginFrame(input);
  const local = h.events.findIndex(row => Array.isArray(row) && row[0] === 'local');
  assert.ok(h.events.findIndex(row => Array.isArray(row) && row[0] === 'relief') < local);
  assert.ok(h.events.indexOf('cloud-publish') < local);
  assert.ok(local < h.events.indexOf('invalidate'));
  assert.ok(h.events.indexOf('invalidate') < h.events.indexOf('encoder'));
  assert.equal(h.context.frame.shadowMethod, 2); assert.equal(h.context.frame.frameAlpha, 1);
  assert.equal(h.context.frame.resetMotionBlur, true);
  assert.equal(input.frameAlpha, .2); assert.equal(input.resetMotionBlur, false);
  h.api.drawView({}); h.api.drawView({});
  assert.deepEqual(h.uploads.map(row => row.value), [2, 2]);
});

test('generated/skip frames do not publish or consume the optical reset', () => {
  const h = host(); h.state.ready = true;
  h.api.beginFrame(Object.freeze(packet({skipSceneRender: true})));
  assert.equal(h.state.active, 0); assert.equal(h.context.frame.frameAlpha, .2);
  assert.equal(h.context.frame.resetMotionBlur, false);
  assert.ok(!h.events.includes('cloud-publish')); assert.ok(!h.events.includes('invalidate'));
  assert.ok(h.events.some(row => Array.isArray(row) && row[0] === 'local' && row[1] === false));
  h.context.encoder = null;
  h.api.beginFrame(Object.freeze(packet()));
  assert.equal(h.state.active, 2); assert.equal(h.context.frame.frameAlpha, 1);
});

test('null default retains caller identity and does not call any local shadow API', () => {
  const h = host({method: null});
  for (const key of ['requestLocalShadowMethod', 'publishLocalShadowMethod', 'getLocalShadowStatus']) {
    h.context.proPipelines[key] = () => assert.fail('default local API call');
  }
  const input = packet(); h.api.beginFrame(input);
  assert.equal(h.context.frame, input); assert.equal(input.shadowMethod, 2);
});

test('async method, reflection, cloud and relief readiness keep active numeric UBO until a real publication', async () => {
  const h = host(), stages = ['method', 'reflection', 'cloud', 'relief'];
  for (const stage of stages) {
    h.context.encoder = null;
    h.api.beginFrame(Object.freeze(packet({reflections: true})));
    h.api.drawView({}); h.api.drawView({});
    assert.deepEqual(h.uploads.slice(-2).map(row => row.value), [0, 0], stage);
    assert.equal(h.state.active, 0);
    await Promise.resolve();
  }
  h.state.ready = true; h.context.encoder = null;
  h.api.beginFrame(Object.freeze(packet({skipSceneRender: true, reflections: true})));
  assert.equal(h.context.frame.shadowMethod, 0); assert.equal(h.state.active, 0);
  h.context.encoder = null;
  h.api.beginFrame(Object.freeze(packet({reflections: true})));
  h.api.drawView({}); h.api.drawView({});
  assert.deepEqual(h.uploads.slice(-2).map(row => row.value), [2, 2]);
  assert.equal(h.context.frame.frameAlpha, 1); assert.equal(h.context.frame.resetMotionBlur, true);
});
