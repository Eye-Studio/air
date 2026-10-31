import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const method = source.slice(source.indexOf('      beginFrame(nextFrame)'), source.indexOf('      drawView(view)'));

function host({ lazy = true } = {}) {
  const events = [], state = { ready: false };
  const context = { disposed: false, encoder: null, frame: null, primaryHitDiagnostics: false,
    primaryWater: true, primaryTransmission: true, worldGeometry: true,
    cloudTransport: false, lazyCloudTransport: lazy,
    proPipelines: { cloudTransport: false,
      publishCore: () => false, isCoreReady: () => true,
      setCloudTransportDemand(value) { events.push(['demand', value]); },
      publishCloudTransport() { events.push('publish'); this.cloudTransport = state.ready; return state.ready; } },
    ensureCloudAtmosphere() { events.push('cloudAtmosphere'); },
    refitPublication: null, overlayViews: [], gpuTimer: null,
    characterPass: null, rigidPass: null, rocketPlumePass: null,
    device: { createCommandEncoder() { events.push('encoder'); return {}; } },
    targets: { beginFrame(frame) { events.push(['frame', frame.cloudLayer?.enabled]); } },
  };
  vm.runInNewContext(`this.begin = ({${method}}).beginFrame;`, context);
  return { context, events, state };
}

test('core publication never accepts an upstream generated-frame packet',()=>{
  const {context,events}=host({lazy:false});let ready=false,publishes=0;
  context.proPipelines.isCoreReady=()=>ready;
  context.proPipelines.publishCore=()=>{publishes++;ready=true;return true;};
  assert.throws(()=>context.begin({skipSceneRender:true,gravityBodyRadius:6371000}),/real scene packet/);
  assert.equal(publishes,0);assert.equal(events.includes('encoder'),false);
  const packet={skipSceneRender:false,gravityBodyRadius:6371000};context.begin(packet);
  assert.equal(publishes,1);assert.equal(packet.frameAlpha,1);assert.equal(packet.resetMotionBlur,true);
  assert.ok(events.includes('encoder'));
});

test('pending cloud demand renders the existing graph without mutating the game cloud object', () => {
  const { context, events } = host(), desired = { enabled: true, density: .7 };
  const packet = { cloudLayer: desired, gravityBodyRadius: 6371000 };
  context.begin(packet);
  assert.equal(desired.enabled, true); assert.notEqual(packet.cloudLayer, desired);
  assert.equal(packet.cloudLayer.enabled, false); assert.equal(packet.cloudLayer.density, .7);
  assert.deepEqual(events, [['demand', true], 'publish', 'encoder', ['frame', false]]);
});

test('prepared clouds publish before encoder creation and invalidate optical/frame history', () => {
  const { context, events, state } = host(); state.ready = true;
  const desired = { enabled: true }, packet = { cloudLayer: desired, gravityBodyRadius: 6371000,
    frameAlpha: .2, resetMotionBlur: false, skipSceneRender: false };
  context.begin(packet);
  assert.equal(packet.cloudLayer, desired); assert.equal(packet.cloudLayer.enabled, true);
  assert.equal(packet.frameAlpha, 1); assert.equal(packet.resetMotionBlur, true); assert.equal(packet.skipSceneRender, false);
  assert.ok(events.indexOf('publish') < events.indexOf('encoder'));
  const count = events.length;
  assert.throws(() => context.begin(packet), /previous frame unfinished/);
  assert.equal(events.length, count, 'a second view/frame cannot switch a graph while the encoder is open');
});

test('frame-generation repeats do not publish a new graph without a real scene draw', () => {
  const { context, events, state } = host(); state.ready = true;
  const desired = { enabled: true };
  const skipped = { cloudLayer: desired, skipSceneRender: true, frameAlpha: .2 };
  context.begin(skipped);
  assert.equal(events.includes('publish'), false);
  assert.equal(skipped.cloudLayer.enabled, false); assert.equal(skipped.skipSceneRender, true);
  assert.equal(skipped.frameAlpha, .2);
  context.encoder = null;
  const rendered = { cloudLayer: desired, skipSceneRender: false, frameAlpha: .2 };
  context.begin(rendered);
  assert.equal(rendered.cloudLayer.enabled, true); assert.equal(rendered.frameAlpha, 1);
});

test('static capability and incompatible topology reject before demand/publication/frame mutation', () => {
  const fixed = host({ lazy: false });
  assert.throws(() => fixed.context.begin({ cloudLayer: { enabled: true } }), /requires cloud transport/);
  assert.deepEqual(fixed.events, []); assert.equal(fixed.context.frame, null);
  const deferred = host(); deferred.context.worldGeometry = false;
  assert.throws(() => deferred.context.begin({ gravityBodyRadius: 6371000 }), /requires world geometry/);
  assert.deepEqual(deferred.events, []); assert.equal(deferred.context.frame, null);
});

test('ordinary browser selects clear startup and requested/actual cloud status remains explicit and localized', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.match(app, /cloudTransport: cloudLayer.enabled === true,\s*lazyCloudTransport: true/);
  const update = app.match(/function updateCloudTransportStatus\(\) \{[\s\S]*?\n\}/)[0];
  const element = { textContent: '', title: '' }, status = { capable: false, state: 'compiling' };
  const context = { document: { getElementById: () => element }, cloudLayer: { enabled: true },
    observedCloudCapability: false, forceResetAccumulation: false, lastRayCamState: {},
    rhi: { getReflectionCompilationStatus: () => ({ clouds: status }) },
    window: { EngineSettingsLocale: { translate: key => 'localized:' + key, getLanguage: () => 'ru' } } };
  vm.runInNewContext(update + '\nthis.update = updateCloudTransportStatus;', context);
  context.update(); assert.match(element.textContent, /localized:Clouds requested/);
  status.capable = true; status.state = 'ready'; context.update(); assert.equal(element.textContent, 'localized:Clouds: active.');
  assert.equal(context.forceResetAccumulation, true); assert.equal(context.lastRayCamState, null,
    'publication must also restart the host path-sample count/camera history on its next frame');
  context.forceResetAccumulation = false; context.update(); assert.equal(context.forceResetAccumulation, false);
  status.capable = false; status.state = 'error'; status.error = 'compiler failed'; context.update();
  assert.match(element.textContent, /Turn clouds off and on/); assert.equal(element.title, 'compiler failed');
  context.cloudLayer.enabled = false; context.update(); assert.equal(element.textContent, 'localized:Clouds: off.');
});
