import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createGlassHostLifetime } from '../env/browser/glass-liquid-lifetime.mjs';
import { setImmediate as tick } from 'node:timers/promises';

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function menu(t, url = 'https://localhost/ground/', scene = 'orbit') {
  const window = new EventTarget();
  const storage = () => {
    const values = new Map();
    return { getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key) };
  };
  const element = () => {
    const node = new EventTarget();
    const classes = new Set(['hidden']);
    node.classList = { add: name => classes.add(name), remove: name => classes.delete(name),
      contains: name => classes.has(name) };
    node.click = () => node.dispatchEvent(new Event('click'));
    node.focus = () => {};
    return node;
  };
  const document = new EventTarget();
  const nodes = new Map(['sceneMenu', 'sceneExitStatus', 'menuSettingsBtn', 'backToMenuBtn',
    'leaveGroundBtn'].map(id => [id, element()]));
  const cards = [...source('index.html').matchAll(/<button\b([^>]*data-scene-id="([^"]+)"[^>]*)>([\s\S]*?)<\/button>/g)]
    .map(([, attributes, sceneId, body]) => {
      const card = element();
      card.dataset = { sceneId };
      card.disabled = /\bdisabled\b/.test(attributes);
      card.querySelector = selector => {
        const className = selector.slice(1);
        const match = body.match(new RegExp(`<span class="${className}">([^<]*)<`));
        return match ? { textContent: match[1] } : null;
      };
      return card;
    });
  document.body = element();
  document.getElementById = id => nodes.get(id) ?? null;
  document.querySelectorAll = selector => selector === '[data-scene-id]' ? cards
    : selector.includes('[data-scene-id="rocket"]') ? cards.filter(card => card.dataset.sceneId === 'rocket') : [];
  document.querySelector = selector => selector === '[data-scene-id]' ? cards[0]
    : document.querySelectorAll(selector)[0] ?? null;
  window.document = document;
  window.Event = Event;
  window.sessionStorage = storage();
  window.localStorage = storage();
  const calls = [];
  window.sessionStorage.setItem('glActiveScene', scene);
  window.EngineWaterGpuPacket = { DEFAULT_STORM: 0, DEFAULT_WIND_SPEED: 2 };
  window.createRHI = () => assert.fail('menu allocated RHI');
  window.navigator = {};
  Object.defineProperty(window.navigator, 'gpu', {
    get() { assert.fail('menu accessed WebGPU'); },
  });
  window.EngineSettingsRegistry = { SETTING_BINDINGS: [] };
  window.EngineWaterWeatherControls = { CONTROLS: [] };
  window.EngineSettingsUI = { createSettingsUI: () => ({ elements: { controlsPanel: element() } }) };
  const location = {
    href: url, pathname: new URL(url).pathname,
    assign: href => calls.push(['assign', href]),
    reload: () => calls.push(['reload']),
  };
  const context = {
    window, document: window.document, URL, Event: window.Event,
    sessionStorage: window.sessionStorage, localStorage: window.localStorage, location,
    history: { replaceState: (_, __, href) => {
      location.href = href;
      calls.push(['replace', href]);
    } },
    console: { error: (...args) => calls.push(['error', ...args]) },
  };
  vm.runInNewContext(source('env/browser/scene-menu.js'), context);
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  return { window, doc: window.document, api: window.EngineSceneMenu, calls, context };
}

test('glass menu return stays in-page and next scene waits for actual host retirement', async t => {
  const { api, window, calls, doc } = menu(t, 'https://localhost/ground/?scene=glass-liquid', 'glass-liquid');
  const life = createGlassHostLifetime();
  life.attachMenuLifecycle(window, api);
  let destroyed = 0;
  api.returnToMenu();
  assert.equal(life.stopped, true);
  assert.equal(doc.body.classList.contains('menu-mode'), true);
  assert.ok(!calls.some(([kind]) => kind === 'reload'));
  const navigation = api.pickScene('earth');
  await tick();
  assert.ok(!calls.some(([kind]) => kind === 'assign'));
  // Device acquisition may finish after the user has already left the scene.
  life.own({ device: { destroy() { destroyed++; } } });
  life.markInitSettled();
  await navigation;
  assert.equal(destroyed, 1);
  assert.equal(calls.filter(([kind]) => kind === 'assign').length, 1);
  assert.equal(new URL(calls.find(([kind]) => kind === 'assign')[1]).searchParams.get('scene'), 'earth');
});

test('rocket is an enabled normal menu card with explicit experimental/staging labels', t => {
  const { doc, api, window, calls } = menu(t);
  api.show();
  const cards = doc.querySelectorAll('#sceneMenu button[data-scene-id="rocket"]');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].disabled, false);
  assert.match(cards[0].querySelector('.sceneMenu__title').textContent, /экспериментальный запуск/);
  assert.match(cards[0].querySelector('.sceneMenu__desc').textContent, /разделение ступеней ещё в разработке/);
  assert.equal(doc.getElementById('sceneMenu').classList.contains('hidden'), false);
  assert.equal(window.sessionStorage.getItem('glActiveScene'), null);
  assert.deepEqual(calls, []);
});

test('GROUND route recognizes rocket and still clears missing or invalid scene selections', t => {
  for (const [query, expected] of [['?scene=rocket', 'rocket'], ['', null],
    ['?scene=invalid', null], ['?scene=earth', 'earth'], ['?scene=glass-liquid', 'glass-liquid']]) {
    const { window } = menu(t, `https://localhost/ground/${query}`, 'rocket');
    assert.equal(window.sessionStorage.getItem('glActiveScene'), expected);
  }
  const root = menu(t, 'https://localhost/?scene=earth', 'rocket');
  assert.equal(root.window.sessionStorage.getItem('glActiveScene'), 'rocket');
});

test('rocket card click waits for teardown and preserves unrelated URL state', async t => {
  const { doc, api, window, calls } = menu(t, 'https://localhost/ground/?framePerf=1#launch');
  let finish;
  api.trackTeardown(new Promise(resolve => { finish = resolve; }));
  let returns = 0;
  window.addEventListener('air:return-to-menu', () => returns++);
  doc.querySelector('[data-scene-id="rocket"]').click();
  await tick();
  assert.equal(returns, 1);
  assert.equal(window.sessionStorage.getItem('glActiveScene'), null);
  assert.ok(!calls.some(([kind]) => kind === 'assign' || kind === 'reload'));
  await api.pickScene('earth');
  finish();
  await tick();
  assert.equal(window.sessionStorage.getItem('glActiveScene'), 'rocket');
  assert.deepEqual(calls.filter(([kind]) => kind === 'assign'), [
    ['assign', 'https://localhost/ground/?framePerf=1&scene=rocket#launch'],
  ]);
});

test('rocket selection outside GROUND uses existing session/reload semantics', async t => {
  const { api, window, calls } = menu(t, 'https://localhost/?qa=1');
  await api.pickScene('rocket');
  assert.equal(window.sessionStorage.getItem('glActiveScene'), 'rocket');
  assert.deepEqual(calls, [['reload']]);
});

test('Earth GPS and geographic-camera parameters do not leak into other menu scenes', async t => {
  for(const target of ['lab-room','orbit','lake','glass-liquid','rocket']) {
    const {api,calls,context}=menu(t,'https://localhost/ground/?scene=earth&spawnLat=55.75&spawnLat=56&spawnLon=37.62&geoLat=55.75&geoLon=37.62&geoHeight=500&geoSun=1&qa=planet-shadows&framePerf=1&gpuPassPerf=1#camera','earth');
    await api.pickScene(target);
    const assigned=calls.find(([kind])=>kind==='assign');
    assert.ok(assigned,target);
    const url=new URL(assigned[1]);
    assert.equal(url.searchParams.get('scene'),target);
    for(const key of ['spawnLat','spawnLon','geoLat','geoLon','geoHeight','geoSun','qa'])
      assert.equal(url.searchParams.has(key),false,`${target}/${key}`);
    assert.equal(url.searchParams.get('framePerf'),'1');
    assert.equal(url.searchParams.get('gpuPassPerf'),'1');
    assert.equal(url.hash,'#camera');
    vm.runInNewContext(source('env/browser/scene-location.js'),{...context,URLSearchParams});
    assert.equal(context.window.EngineSceneLocation.parse(url.search,
      {scene:target==='rocket'?'earth':target,rocketMission:target==='rocket'}),null);
  }
});

test('Earth re-entry keeps authored location but exits a fixed QA view', async t => {
  const {api,calls,context}=menu(t,'https://localhost/ground/?scene=earth&spawnLat=55.75&spawnLon=37.62&geoLat=55.75&geoLon=37.62&geoHeight=500&geoSun=1&qa=planet-shadows&framePerf=1','earth');
  await api.pickScene('earth');
  const url=new URL(calls.find(([kind])=>kind==='assign')[1]);
  assert.equal(url.searchParams.get('spawnLat'),'55.75');
  assert.equal(url.searchParams.get('spawnLon'),'37.62');
  assert.equal(url.searchParams.get('geoHeight'),'500');
  assert.equal(url.searchParams.get('geoSun'),'1');
  assert.equal(url.searchParams.has('qa'),false);
  assert.equal(url.searchParams.get('framePerf'),'1');
  // The real location parser remains strict; the host fixes ownership, not validation.
  vm.runInNewContext(source('env/browser/scene-location.js'),{...context,URLSearchParams});
  assert.equal(context.window.EngineSceneLocation.parse(url.search,{scene:'earth'}).latDeg,55.75);
});

test('rocket return uses normal in-page lifecycle, not experimental-host reload', t => {
  const { api, window, doc, calls } = menu(t, 'https://localhost/ground/?scene=rocket&framePerf=1#launch');
  let returns = 0;
  window.addEventListener('air:return-to-menu', () => returns++);
  api.returnToMenu();
  assert.equal(window.sessionStorage.getItem('glActiveScene'), null);
  assert.equal(returns, 1);
  assert.equal(doc.body.classList.contains('menu-mode'), true);
  assert.deepEqual(calls, [['replace', 'https://localhost/ground/?framePerf=1#launch']]);
});

test('failed teardown blocks rocket navigation and invalid IDs remain ignored', async t => {
  const { api, window, doc, calls } = menu(t);
  await api.pickScene('not-a-scene');
  assert.deepEqual(calls, []);
  api.trackTeardown(Promise.reject(new Error('cleanup failed')));
  await api.pickScene('rocket');
  assert.equal(window.sessionStorage.getItem('glActiveScene'), null);
  assert.ok(!calls.some(([kind]) => kind === 'assign' || kind === 'reload'));
  assert.match(doc.getElementById('sceneExitStatus').textContent, /Ошибка завершения GPU/);
  await assert.rejects(api.whenIdle(), /cleanup failed/);
});

test('fresh menu still exits actual app bootstrap before renderer admission', t => {
  const { api, context, doc, calls } = menu(t);
  let shows = 0;
  const show = api.show;
  api.show = () => { shows++; show(); };
  const app = source('env/browser/app.js');
  const end = app.indexOf('const ACTIVE_SCENE = selectedScene;');
  assert.ok(end > 0);
  context.URLSearchParams = URLSearchParams;
  context.location.search = '';
  context.location.hostname = 'localhost';
  vm.runInNewContext(`${app.slice(0, end)}\nthrow new Error('menu fell through');\n}\ncreateSceneScope();\n})();`, context);
  context.window.__glBrowserAppBoot();
  doc.dispatchEvent(new context.window.Event('DOMContentLoaded'));
  assert.equal(shows, 1);
  assert.deepEqual(calls, []);
});

test('ordinary soft navigation waits, admits one start and permits later selections', async t => {
  const { api, window, context, calls, doc } = menu(t, 'https://localhost/ground/?qa=lab-front&framePerf=1');
  let finish;
  api.trackTeardown(new Promise(resolve => { finish = resolve; }));
  const starts = [];
  window.EngineBrowserSceneHost = { async start({ canStart }) {
    assert.ok(canStart());
    starts.push(window.sessionStorage.getItem('glActiveScene'));
  } };
  const first = api.pickScene('lab-room');
  await tick();
  await api.pickScene('orbit');
  assert.deepEqual(starts, []);
  finish();
  await first;
  assert.deepEqual(starts, ['lab-room']);
  assert.equal(new URL(context.location.href).searchParams.has('qa'), false);
  await api.pickScene('earth');
  assert.deepEqual(starts, ['lab-room', 'earth']);
  assert.ok(!calls.some(([kind]) => kind === 'assign' || kind === 'reload'));
  assert.equal(doc.getElementById('sceneExitStatus').textContent, '');
});

test('menu return while teardown is pending cancels the requested soft start', async t => {
  const { api, window, doc } = menu(t);
  let finish;
  api.trackTeardown(new Promise(resolve => { finish = resolve; }));
  let starts = 0;
  window.EngineBrowserSceneHost = { start() { starts++; } };
  const pending = api.pickScene('earth');
  await tick();
  api.returnToMenu();
  finish();
  await pending;
  assert.equal(starts, 0);
  assert.equal(window.sessionStorage.getItem('glActiveScene'), null);
  assert.equal(doc.getElementById('sceneExitStatus').textContent, '');
  await api.pickScene('orbit');
  assert.equal(starts, 1);
});

test('failed soft start releases admission and retains its visible error', async t => {
  const { api, window, doc } = menu(t);
  window.EngineBrowserSceneHost = { async start() { throw Error('scope failure'); } };
  await api.pickScene('earth');
  assert.match(doc.getElementById('sceneExitStatus').textContent, /Ошибка/);
  let starts = 0;
  window.EngineBrowserSceneHost.start = async () => { starts++; };
  await api.pickScene('lab-room');
  assert.equal(starts, 1);
});

test('Glass source and target keep full-document ownership even with a scene factory', async t => {
  for (const [from, to] of [['glass-liquid', 'earth'], ['earth', 'glass-liquid']]) {
    const { api, window, calls } = menu(t, `https://localhost/ground/?scene=${from}`, from);
    window.EngineBrowserSceneHost = { start() { assert.fail('Glass used ordinary host'); } };
    await api.pickScene(to);
    assert.equal(calls.filter(([kind]) => kind === 'assign').length, 1);
  }
});
