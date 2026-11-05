import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createAdaptiveAerial } from '../rhi/adaptive-aerial.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const app = read('../env/browser/app.js');
const update = app.match(/function updateAdaptiveAtmosphereStatus\(\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(update, 'extract the actual production status function');
const messages = {
  waiting: 'Atmosphere optimization: waiting for a suitable view.',
  unavailable: 'Atmosphere optimization: available in the Earth scene.',
  error: 'Atmosphere optimization failed. Turn it off and on to retry.',
  off: 'Atmosphere optimization: off.',
  preparing: 'Atmosphere optimization: preparing shaders; standard rendering continues.',
  active: 'Atmosphere optimization: active for this view.',
  ready: 'Atmosphere optimization: ready; standard rendering for this view.',
};

function host({ automatic = {}, selection = {}, scene = 'earth', rocket = false,
  absentRHI = false, absentElement = false } = {}) {
  let language = 'en', text = '', title = '', reads = 0;
  const writes = { text: 0, title: 0 };
  const element = {
    get textContent() { return text; },
    set textContent(value) { writes.text++; text = String(value); },
    get title() { return title; },
    set title(value) { writes.title++; title = String(value); },
  };
  const status = { automatic, selection };
  const rhi = new Proxy({ getAerialFieldStatus() { reads++; return status; } }, {
    get(target, key) {
      assert.equal(key, 'getAerialFieldStatus', `unexpected RHI work: ${String(key)}`);
      return target[key];
    },
  });
  const context = {
    window: {}, localStorage: { getItem: () => language },
    ACTIVE_SCENE: scene, rocketMission: rocket, rhi: absentRHI ? null : rhi,
    document: { getElementById(id) {
      assert.equal(id, 'adaptiveAtmosphereStatus');
      return absentElement ? null : element;
    } },
  };
  vm.createContext(context);
  vm.runInContext(read('../engine/settings-locale.js'), context);
  vm.runInContext(`${update}\nthis.update = updateAdaptiveAtmosphereStatus;`, context);
  const locale = context.window.EngineSettingsLocale;
  function expectMessage(key) {
    context.update();
    assert.equal(element.textContent, locale.translate(messages[key], language));
  }
  return { context, status, element, writes, locale, expectMessage,
    setLanguage(value) { language = value; }, get reads() { return reads; } };
}

const cases = [
  ['waiting', {}],
  ['preparing', { automatic: { requested: true, state: 'preparing' } }],
  ['ready', { automatic: { prepared: true, active: true }, selection: { active: false } }],
  ['active', { automatic: { prepared: true, active: true }, selection: { active: true } }],
  ['ready', { automatic: { prepared: true, active: false }, selection: { active: true } }],
  ['error', { automatic: { state: 'error', error: 'compiler failed', requested: true } }],
  ['off', { automatic: { requested: false, prepared: true, active: true }, selection: { active: true } }],
  ['unavailable', { scene: 'orbit', automatic: { state: 'error' } }],
  ['unavailable', { rocket: true, automatic: { active: true }, selection: { active: true } }],
  ['waiting', { absentRHI: true }],
];

for (const [index, [key, options]] of cases.entries()) {
  test(`actual status branch ${index}: ${key}, localized and write-stable`, () => {
    const h = host(options);
    h.expectMessage(key);
    assert.equal(h.element.title, options.automatic?.error ?? '');
    const english = h.element.textContent;
    const initialWrites = { ...h.writes };
    h.expectMessage(key);
    assert.deepEqual(h.writes, initialWrites, 'unchanged status must not rewrite the DOM');
    h.setLanguage('ru');
    h.expectMessage(key);
    assert.notEqual(h.element.textContent, english, 'real Russian translation must exist');
    assert.equal(h.writes.text, initialWrites.text + 1);
    assert.equal(h.writes.title, initialWrites.title);
    const russianWrites = { ...h.writes };
    h.expectMessage(key);
    assert.deepEqual(h.writes, russianWrites);
    h.setLanguage('en');
    h.expectMessage(key);
    assert.equal(h.element.textContent, english);
    assert.equal(h.reads, options.absentRHI ? 0 : 5);
  });
}

test('published bank changes message with actual view selection and clears stale error title', () => {
  const h = host({ automatic: { prepared: true, active: true }, selection: { active: false } });
  h.expectMessage('ready');
  h.status.selection.active = true;
  h.expectMessage('active');
  h.status.automatic.state = 'error';
  h.status.automatic.error = 'compile rejected';
  h.expectMessage('error');
  assert.equal(h.element.title, 'compile rejected');
  h.status.automatic = { requested: false };
  h.expectMessage('off');
  assert.equal(h.element.title, '');
});

for (const failure of [false, 0, '', null, undefined]) {
  test(`falsey lifecycle rejection ${String(failure)} remains an error, without retry`, async () => {
    let preparations = 0;
    const owner = createAdaptiveAerial({ enabled: true,
      prepare() { preparations++; return Promise.reject(failure); },
      publish() { assert.fail('status must not publish'); },
    });
    try {
      await owner.observeEligibleView(true).catch(error => assert.equal(error, failure));
      const h = host({ automatic: owner.getStatus() });
      h.expectMessage('error');
      assert.equal(h.element.title, String(failure));
      const writes = { ...h.writes };
      h.expectMessage('error');
      assert.deepEqual(h.writes, writes);
      assert.equal(preparations, 1, 'status must not admit another compiler request');
    } finally {
      await owner.close();
    }
  });
}

test('missing status element returns before querying RHI', () => {
  const h = host({ absentElement: true });
  h.context.update();
  assert.equal(h.reads, 0);
  assert.deepEqual(h.writes, { text: 0, title: 0 });
});

test('RHI without optional status API stays waiting', () => {
  const h = host();
  h.context.rhi = {};
  h.expectMessage('waiting');
  assert.equal(h.reads, 0);
});

test('production language event and frame update are wired to the actual function', () => {
  assert.match(app, /listenScene\(document\.getElementById\('controls'\), 'air:settings-language', updateAdaptiveAtmosphereStatus\);/);
  assert.match(app.slice(app.indexOf(update) + update.length), /\n  updateAdaptiveAtmosphereStatus\(\);/);
  assert.match(read('../index.html'), /id="adaptiveAtmosphereStatus" role="status" aria-live="polite"/);
});
