import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const start = app.indexOf('function shouldUseProgressiveCore(');
const end = app.indexOf('\nfunction createSceneScope()', start);
assert.ok(start > 0 && end > start);
const context = { URLSearchParams };
vm.runInNewContext(app.slice(start, end), context);
const choose = options => context.shouldUseProgressiveCore({ scene: 'earth', rocketMission: false,
  precisionQA: false, hostname: 'airengine.tech', search: '', ...options });

test('ordinary Earth previews without diagnostic flags on local and public hosts', () => {
  for (const hostname of ['airengine.tech', '192.168.2.80', 'localhost', '127.0.0.1', '[::1]']) {
    assert.equal(choose({ hostname }), true);
    assert.equal(choose({ hostname, search: '?scene=earth&progressiveCore=0' }), false);
  }
});

test('precision controls never preview; other scenes keep existing defaults', () => {
  for (const search of ['', '?progressiveCore=1&framePerf=1', '?progressiveCore=0']) {
    assert.equal(choose({ precisionQA: true, hostname: 'localhost', search }), false);
  }
  for (const scene of ['lab-room', 'lake', 'glass-liquid']) assert.equal(choose({ scene }), false);
});

test('ordinary Orbit previews unless explicitly disabled or in precision QA', () => {
  for (const hostname of ['airengine.tech', '192.168.2.80', 'localhost']) {
    assert.equal(choose({ scene: 'orbit', hostname }), true);
    assert.equal(choose({ scene: 'orbit', hostname, search: '?progressiveCore=0' }), false);
    assert.equal(choose({ scene: 'orbit', hostname, precisionQA: true }), false);
  }
});

test('Rocket previews on ordinary hosts, while explicit opt-out and precision retain control behavior', () => {
  for (const hostname of ['airengine.tech', '192.168.2.80', 'localhost']) {
    assert.equal(choose({ rocketMission: true, hostname }), true);
    assert.equal(choose({ rocketMission: true, hostname, search: '?progressiveCore=0' }), false);
    assert.equal(choose({ rocketMission: true, hostname, precisionQA: true }), false);
  }
  assert.doesNotMatch(app,/preferPointPair:/,'Unqualified canonical actor cost must not alter ordinary source admission');
});

test('other scenes retain explicit loopback diagnostic opt-in only', () => {
  for (const scene of ['lab-room', 'lake']) {
    for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
      assert.equal(choose({ scene, hostname, search: '?framePerf=1&progressiveCore=1' }), true);
      assert.equal(choose({ scene, hostname, search: '?progressiveCore=1' }), false);
    }
    assert.equal(choose({ scene, search: '?framePerf=1&progressiveCore=1' }), false);
  }
  assert.match(app, /const progressiveCore = shouldUseProgressiveCore\(\{ scene: ACTIVE_SCENE, rocketMission,/);
  assert.match(app, /const lazyPrimaryTransmission = shouldUseLazyPrimaryTransmission/);
});
