import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { profilePassLabels } from '../tools/helpers/profile-pass-labels.mjs';

// Evaluate only the actual pure adapter, never the executable GPU runner.
const source = readFileSync(new URL('../tools/rocket-rhi-frame-gpu.mjs', import.meta.url), 'utf8');
const start = source.indexOf('function profileRocketPassDevice(');
const end = source.indexOf('\nconst sha=', start);
assert.ok(start >= 0 && end > start);
const adapterSource = source.slice(start, end);
const adapt = vm.runInNewContext(adapterSource + '\nprofileRocketPassDevice', { profilePassLabels });

function fixture() {
  const events = [], layouts = {}, command = {};
  const encoder = {
    pushDebugGroup(label) { assert.strictEqual(this, encoder); events.push(['push', label]); },
    popDebugGroup() { assert.strictEqual(this, encoder); events.push(['pop']); },
    beginComputePass(descriptor) { assert.strictEqual(this, encoder); events.push(['compute', descriptor]); return pass; },
    beginRenderPass(descriptor) { assert.strictEqual(this, encoder); events.push(['render', descriptor]); return pass; },
    finish(...args) { assert.strictEqual(this, encoder); events.push(['finish', ...args]); return command; },
  };
  const pass = {
    setPipeline(...args) { assert.strictEqual(this, pass); events.push(['pipeline', ...args]); },
    setBindGroup(...args) { assert.strictEqual(this, pass); events.push(['group', ...args]); },
    dispatchWorkgroups(...args) { assert.strictEqual(this, pass); events.push(['dispatch', ...args]); },
    draw(...args) { assert.strictEqual(this, pass); events.push(['draw', ...args]); },
    end() { assert.strictEqual(this, pass); events.push(['end']); },
  };
  const device = {
    get limits() { assert.strictEqual(this, device); return layouts; },
    createCommandEncoder(...args) { assert.strictEqual(this, device); events.push(['encoder', ...args]); return encoder; },
    destroy() { assert.strictEqual(this, device); events.push(['destroy']); },
  };
  return { device, encoder, pass, events, layouts, command };
}

test('disabled adapter preserves device and encoder identity, with no debug calls', () => {
  const f = fixture(), device = adapt(f.device, false);
  assert.strictEqual(device, f.device);
  assert.strictEqual(device.createCommandEncoder({ label: 'normal' }), f.encoder);
  assert.deepEqual(f.events, [['encoder', { label: 'normal' }]]);
});

test('enabled actual adapter forwards descriptors, pipelines, groups and dispatches under neutral workload ranges', () => {
  const f = fixture(), device = adapt(f.device, true), pipeline = {}, group = {}, offsets = new Uint32Array([4]);
  assert.strictEqual(device.limits, f.layouts);
  const encoderDescriptor = { label: 'scene' }, descriptor = { label: 'pro-atmosphere', timestampWrites: { querySet: {} } };
  const encoder = device.createCommandEncoder(encoderDescriptor);
  const pass = encoder.beginComputePass(descriptor);
  pass.setPipeline(pipeline); pass.setBindGroup(0, group, offsets); pass.dispatchWorkgroups(64, 40, 1); pass.end();
  const renderDescriptor = { label: 'post-blit', colorAttachments: [] };
  const render = encoder.beginRenderPass(renderDescriptor); render.draw(3); render.end();
  assert.strictEqual(encoder.finish(), f.command); device.destroy();
  assert.deepEqual(f.events, [['encoder', encoderDescriptor], ['push', 'AirLocalProfile/workload/pro-atmosphere'],
    ['compute', descriptor], ['pipeline', pipeline], ['group', 0, group, offsets], ['dispatch', 64, 40, 1], ['end'], ['pop'],
    ['push', 'AirLocalProfile/workload/post-blit'], ['render', renderDescriptor], ['draw', 3], ['end'], ['pop'], ['finish'], ['destroy']]);
  assert.doesNotMatch(adapterSource, /createShaderModule|create.*Pipeline|createBindGroup|dispatchWorkgroups/);
});

test('downstream encoder interception composes around early pass labels', () => {
  const f = fixture(), early = adapt(f.device, true);
  const downstream = new Proxy(early, { get(target, key) {
    if (key === 'createCommandEncoder') return (...args) => {
      const encoder = target.createCommandEncoder(...args);
      return new Proxy(encoder, { get(e, k) {
        if (k === 'beginComputePass') return descriptor => {
          f.events.push(['observer-before']); const pass = e.beginComputePass(descriptor); f.events.push(['observer-after']); return pass;
        };
        const value = Reflect.get(e, k, e); return typeof value === 'function' ? value.bind(e) : value;
      } });
    };
    const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
  } });
  downstream.createCommandEncoder().beginComputePass({ label: 'lighting' }).end();
  assert.deepEqual(f.events.map(row => row[0]), ['encoder', 'observer-before', 'push', 'compute', 'observer-after', 'end', 'pop']);
});

test('actual strict flag, wrapper position and conditional provenance/report markers stay wired', () => {
  const flagStart = source.indexOf('  assert.ok(process.env.AIR_ROCKET_PROFILE_PASSES');
  const flagEnd = source.indexOf('\n', source.indexOf('  const profilePasses=', flagStart));
  const evaluate = value => vm.runInNewContext(source.slice(flagStart, flagEnd) + '\nprofilePasses',
    { assert, process: { env: { AIR_ROCKET_PROFILE_PASSES: value } } });
  assert.equal(evaluate(undefined), false); assert.equal(evaluate('0'), false); assert.equal(evaluate('1'), true);
  for (const value of ['', 'false', 'true', '01', 1, null]) assert.throws(() => evaluate(value), /Strict pass profiling/);
  const timeline = source.indexOf('if(compilationEvents)rawDevice=compilationTimeline');
  const wrapper = source.indexOf('rawDevice=profileRocketPassDevice(rawDevice,profilePasses,profileCapture?()=>profilePhase:null);');
  assert.ok(wrapper > timeline && wrapper < source.indexOf('if(aerialEligibility)eligibilityCapture='));
  assert.ok(wrapper < source.indexOf('device=new Proxy(rawDevice'));
  assert.ok(source.includes("...(profilePasses?['tools/helpers/profile-pass-labels.mjs']:[])"));
  const roles=(source.match(/profilePassRole:'workload'/g) || []).length;
  assert.ok(roles>=4);
  assert.equal((source.match(/profilePassScope:'pass identity only; not candidate\/reference attribution'/g) || []).length, roles);
  assert.doesNotMatch(adapterSource, /['"](?:reference|candidate)['"]/);
});

test('capture phase is resolved per pass without changing descriptors or ordinary profiling labels',()=>{
  const f=fixture();let phase='startup';
  const device=adapt(f.device,true,()=>phase),encoder=device.createCommandEncoder();
  const descriptor=Object.freeze({label:'pro-atmosphere'});
  for(const value of ['startup','warm','steady']){
    phase=value;encoder.beginComputePass(descriptor).end();
  }
  assert.deepEqual(f.events.filter(row=>row[0]==='push').map(row=>row[1]),[
    'AirLocalProfile/workload/RocketCapture/startup/pro-atmosphere',
    'AirLocalProfile/workload/RocketCapture/warm/pro-atmosphere',
    'AirLocalProfile/workload/RocketCapture/steady/pro-atmosphere']);
  for(const row of f.events.filter(row=>row[0]==='compute'))assert.strictEqual(row[1],descriptor);
  assert.deepEqual(descriptor,{label:'pro-atmosphere'});
});
