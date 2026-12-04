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
const rocketLoop = options => context.shouldUseRocketDirectLineShadowLoop({ rocketMission: true,
  precisionQA: false, hostname: 'localhost', search: '', ...options });
const rocketSpecularLoop = options => context.shouldUseRocketSpecularLineShadowLoop({ rocketMission: true,
  precisionQA: false, hostname: 'localhost', search: '', ...options });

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
  for (const scene of ['lab-room', 'orbit', 'lake', 'glass-liquid']) assert.equal(choose({ scene }), false);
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
  for (const scene of ['lab-room', 'orbit', 'lake']) {
    for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
      assert.equal(choose({ scene, hostname, search: '?framePerf=1&progressiveCore=1' }), true);
      assert.equal(choose({ scene, hostname, search: '?progressiveCore=1' }), false);
    }
    assert.equal(choose({ scene, search: '?framePerf=1&progressiveCore=1' }), false);
  }
  assert.match(app, /const progressiveCore = shouldUseProgressiveCore\(\{ scene: ACTIVE_SCENE, rocketMission,/);
  assert.match(app, /const lazyPrimaryTransmission = shouldUseLazyPrimaryTransmission/);
});

test('rocketDirectLineShadowLoop defaults on for ordinary Rocket and rejects query scene without mission', () => {
  for (const hostname of ['airengine.tech', '192.168.2.80', 'localhost', '127.0.0.1', '[::1]']) {
    assert.equal(rocketLoop({ hostname }), true);
    assert.equal(rocketLoop({ hostname, search: '?scene=rocket' }), true);
  }
  assert.equal(context.shouldUseRocketDirectLineShadowLoop({ rocketMission: false, precisionQA: false,
    hostname: 'localhost', search: '?scene=rocket&rocketDirectLineShadowLoop=1' }), false);
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(rocketLoop({ hostname, search: '?rocketDirectLineShadowLoop=0' }), false);
    assert.equal(rocketLoop({ hostname, search: '?rocketDirectLineShadowLoop=1' }), true);
    assert.equal(rocketLoop({ hostname, search: '?rocketDirectLineShadowLoop=2' }), false);
    assert.equal(rocketLoop({ hostname,
      search: '?rocketDirectLineShadowLoop=1&rocketDirectLineShadowLoop=1' }), false);
    assert.equal(rocketLoop({ rocketMission: false, hostname }), false);
    assert.equal(rocketLoop({ precisionQA: true, hostname }), false);
  }
  const remote = 'airengine.tech';
  assert.equal(rocketLoop({ hostname: remote, search: '?rocketDirectLineShadowLoop=0' }), true);
  assert.equal(rocketLoop({ hostname: '192.168.2.80', search: '?rocketDirectLineShadowLoop=1' }), true);
  assert.equal(rocketLoop({ hostname: remote, search: '?rocketDirectLineShadowLoop=2' }), true);
  assert.equal(rocketLoop({ hostname: remote,
    search: '?rocketDirectLineShadowLoop=0&rocketDirectLineShadowLoop=1' }), true);
  assert.equal(rocketLoop({ hostname: remote,
    search: '?rocketDirectLineShadowLoop=bad&rocketDirectLineShadowLoop=1' }), true);
});

test('production RHI forwards admitted Rocket loop flag without altering ordinary hosts', () => {
  assert.match(app, /directLightingLineShadowLoop: shouldUseRocketDirectLineShadowLoop\(\{ rocketMission, precisionQA,/);
  assert.doesNotMatch(app, /rocketDirectLineShadowLoop.*glassSkyStage/);
});

test('rocketSpecularLineShadowLoop defaults on independently with matching QA opt-out policy', () => {
  for (const hostname of ['airengine.tech', '192.168.2.80', 'localhost', '127.0.0.1', '[::1]']) {
    assert.equal(rocketSpecularLoop({ hostname }), true);
  }
  assert.equal(context.shouldUseRocketSpecularLineShadowLoop({ rocketMission: false, precisionQA: false,
    hostname: 'localhost', search: '?scene=rocket&rocketSpecularLineShadowLoop=1' }), false);
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(rocketSpecularLoop({ hostname, search: '?rocketSpecularLineShadowLoop=0' }), false);
    assert.equal(rocketSpecularLoop({ hostname, search: '?rocketSpecularLineShadowLoop=1' }), true);
    assert.equal(rocketSpecularLoop({ hostname,
      search: '?rocketSpecularLineShadowLoop=1&rocketSpecularLineShadowLoop=1' }), false);
    assert.equal(rocketSpecularLoop({ rocketMission: false, hostname }), false);
    assert.equal(rocketSpecularLoop({ precisionQA: true, hostname }), false);
    assert.equal(rocketSpecularLoop({ hostname,
      search: '?rocketDirectLineShadowLoop=1&rocketSpecularLineShadowLoop=1' }), true);
    assert.equal(rocketLoop({ hostname,
      search: '?rocketDirectLineShadowLoop=1&rocketSpecularLineShadowLoop=1' }), true);
  }
  const remote = 'airengine.tech';
  assert.equal(rocketSpecularLoop({ hostname: remote, search: '?rocketSpecularLineShadowLoop=0' }), true);
  assert.equal(rocketSpecularLoop({ hostname: remote, search: '?rocketSpecularLineShadowLoop=2' }), true);
  assert.equal(rocketSpecularLoop({ hostname: remote,
    search: '?rocketSpecularLineShadowLoop=0&rocketSpecularLineShadowLoop=1' }), true);
  assert.equal(rocketSpecularLoop({ hostname: remote,
    search: '?rocketSpecularLineShadowLoop=bad&rocketSpecularLineShadowLoop=1' }), true);
});

test('production RHI forwards admitted Rocket specular loop flag independently', () => {
  assert.match(app, /specularLightingLineShadowLoop: shouldUseRocketSpecularLineShadowLoop\(\{ rocketMission, precisionQA,/);
  assert.doesNotMatch(app, /rocketSpecularLineShadowLoop.*glassSkyStage/);
});