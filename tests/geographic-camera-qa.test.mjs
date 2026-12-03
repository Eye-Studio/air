import test from 'node:test';
import assert from 'node:assert/strict';
import { installGeographicCameraQA as install } from '../env/browser/geographic-camera-qa.mjs';

const route = { hostname: 'localhost', search: '?scene=earth&reliefSourceCohorts=1&cohortCameraQA=1&geoLat=23&geoHeight=1000' };
function element(tag) {
  return { tag, style: {}, children: [], listeners: new Map(), parent: null, textContent: '',
    append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } },
    remove() { if (this.parent) { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; } },
    addEventListener(name, callback) { this.listeners.set(name, callback); },
    removeEventListener(name, callback) { if (this.listeners.get(name) === callback) this.listeners.delete(name); },
    click() { return this.listeners.get('click')?.(); } };
}
function harness(options = {}) {
  const body = element('body'), applies = [], clears = [], intervals = [], elements = [];
  const document = { body, createElement(tag) { const node = element(tag); elements.push(node); return node; } };
  let stats = { residentKey: null, source: 'single-point-v3' }, statsCalls = 0;
  const dependencies = { location: route, document, apply: value => applies.push(value),
    getStats() { statsCalls++; return stats; },
    setIntervalFn(callback, delay) { intervals.push({ callback, delay }); return 0; },
    clearIntervalFn(id) { clears.push(id); }, ...options };
  return { dependencies, body, document, applies, clears, intervals, elements,
    get statsCalls() { return statsCalls; }, setStats(value) { stats = value; },
    mount() { return install(dependencies); },
    find(id) { return elements.find(node => node.id === id); },
    button(text) { return elements.find(node => node.tag === 'button' && node.textContent === text); } };
}

test('exact loopback route gates reject without DOM, timer, stats or automatic application', () => {
  const valid = new URLSearchParams(route.search);
  const routes = [undefined, { ...route, hostname: 'airengine.tech' }, { ...route, hostname: 'localhost.evil' },
    { ...route, hostname: 'LOCALHOST' }, { ...route, search: '' }];
  for (const [name, value] of [['scene', 'orbit'], ['scene', 'Earth'], ['reliefSourceCohorts', '0'], ['cohortCameraQA', '0']]) {
    const params = new URLSearchParams(valid); params.set(name, value); routes.push({ ...route, search: '?' + params });
    params.delete(name); routes.push({ ...route, search: '?' + params });
  }
  for (const extra of ['&qa=', '&qa=planet-shadows', '&cohortCameraQA=0']) routes.push({ ...route, search: route.search + extra });
  for (const location of routes) {
    const h = harness({ location }); assert.equal(h.mount(), null);
    assert.equal(h.elements.length, 0); assert.equal(h.body.children.length, 0);
    assert.equal(h.intervals.length, 0); assert.equal(h.applies.length, 0); assert.equal(h.statsCalls, 0);
  }
});

test('Orbit descent coordinates are a separate loopback profiling control', () => {
  const search = '?scene=orbit&framePerf=1&orbitDescentQA=1&geoLat=23&geoHeight=200000';
  const h = harness({ location: { ...route, search } });
  const controller = h.mount();
  assert.ok(controller);
  assert.equal(h.applies.length, 0);
  h.find('geographicCameraQA-height').value = '1000';
  h.button('Apply camera coordinates').click();
  assert.deepEqual(h.applies, [{ name: 'custom', lat: 23, lon: 0.05, height: 1000 }]);
  controller.dispose();
  for (const location of [
    { ...route, search: search.replace('&framePerf=1', '') },
    { ...route, search: search + '&orbitDescentQA=0' },
    { ...route, search: search + '&qa=orbit-far' },
    { hostname: 'airengine.tech', search },
  ]) assert.equal(harness({ location }).mount(), null);
});

test('Rocket atmosphere QA is loopback-only, coordinate-free and resets timings after aerial selection', () => {
  const search = '?scene=rocket&framePerf=1&rocketAerialFieldQA=1';
  const calls = [];
  const aerialBenchmark = {
    select: enabled => calls.push(enabled),
    reset: () => calls.push('reset'),
  };
  const h = harness({ location: { ...route, search }, aerialBenchmark });
  const controller = h.mount();
  assert.ok(controller);
  assert.equal(h.applies.length, 0);
  assert.equal(h.button('Camera east (.075)'), undefined);
  assert.equal(h.button('Apply camera coordinates'), undefined);
  assert.equal(h.find('geographicCameraQA-lat'), undefined);
  assert.equal(h.button('Reset frame timings'), undefined);
  assert.deepEqual(calls, []);
  h.button('Use canonical atmosphere').click();
  h.button('Use RGB aerial field').click();
  assert.deepEqual(calls, [false, 'reset', true, 'reset']);
  const broken = harness({
    location: { ...route, search },
    aerialBenchmark: {
      select() { throw Error('select rejected'); },
      reset: () => calls.push('late-reset'),
    },
  });
  const other = broken.mount();
  broken.button('Use canonical atmosphere').click();
  assert.match(broken.find('geographicCameraQAStatus').textContent, /select rejected/);
  assert.equal(calls.filter(value => value === 'late-reset').length, 0);
  other.dispose();
  controller.dispose();
  h.button('Use canonical atmosphere').click();
  assert.deepEqual(calls, [false, 'reset', true, 'reset']);
  for (const location of [
    { ...route, search: search.replace('&framePerf=1', '') },
    { ...route, search: search.replace('rocketAerialFieldQA=1', 'rocketAerialFieldQA=0') },
    { ...route, search: search + '&qa=rocket' },
    { hostname: 'airengine.tech', search },
  ]) assert.equal(harness({ location, aerialBenchmark }).mount(), null);
});

test('Orbit benchmark controls are explicit, local and torn down with the panel', () => {
  const search = '?scene=orbit&framePerf=1&orbitDescentQA=1&geoLat=23&geoHeight=1000';
  const calls = [];
  const aerialBenchmark = { select: enabled => calls.push(enabled), reset: () => calls.push('reset') };
  const h = harness({ location: { ...route, search: search + '&aerialAuto=1' }, aerialBenchmark });
  const controller = h.mount();
  assert.deepEqual(calls, []);
  const off = h.button('Use canonical atmosphere');
  off.click(); h.button('Use RGB aerial field').click(); h.button('Reset frame timings').click();
  assert.deepEqual(calls, [false, true, 'reset']);
  controller.dispose(); off.click();
  assert.deepEqual(calls, [false, true, 'reset']);
  for (const base of [search, route.search + '&aerialAuto=1', search + '&aerialAuto=1&aerialAuto=1']) {
    const gated = harness({ location: { ...route, search: base }, aerialBenchmark });
    gated.mount().dispose();
    assert.equal(gated.button('Use canonical atmosphere'), undefined);
  }
});

test('offscreen resolution benchmark sends only explicit scale changes', () => {
  const search = '?scene=orbit&framePerf=1&orbitDescentQA=1&geoLat=23&geoHeight=1000';
  const calls = [];
  const resolutionBenchmark = { select: scale => calls.push(scale) };
  const h = harness({ location: { ...route, search: search + '&offscreenDisplayQA=1' }, resolutionBenchmark });
  const controller = h.mount();
  assert.deepEqual(calls, []);
  const scale4 = h.button('Use render scale 4');
  scale4.click(); h.button('Use render scale 2').click();
  controller.dispose(); scale4.click();
  assert.deepEqual(calls, [4, 2]);
  const ordinary = harness({ location: { ...route, search }, resolutionBenchmark });
  ordinary.mount().dispose();
  assert.equal(ordinary.button('Use render scale 4'), undefined);
});

test('two visible buttons apply exact geographic camera waypoints only on clicks; snapshots refresh', () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    const h = harness({ location: { ...route, hostname } }), controller = h.mount();
    assert.ok(Object.isFrozen(controller)); assert.equal(h.body.children.length, 1);
    assert.equal(h.applies.length, 0); assert.equal(h.intervals.length, 1); assert.equal(h.intervals[0].delay, 500);
    const status = h.find('geographicCameraQAStatus');
    assert.deepEqual(JSON.parse(status.textContent), { lastWaypoint: null,
      stats: { residentKey: null, source: 'single-point-v3' }, error: null });
    h.button('Camera east (.075)').click(); h.button('Camera actor (.05)').click();
    assert.deepEqual(h.applies, [{ name: 'east', lat: 23, lon: 0.075, height: 1000 },
      { name: 'actor', lat: 23, lon: 0.05, height: 1000 }]);
    assert.equal(JSON.parse(status.textContent).lastWaypoint.name, 'actor');
    h.setStats({ residentKey: 'actor', source: 'full' }); h.intervals[0].callback();
    assert.equal(JSON.parse(status.textContent).stats.source, 'full');
    assert.equal(h.applies.length, 2); controller.dispose(); assert.deepEqual(h.clears, [0]);
  }
});

test('geographic query validation rejects blanks, absent/nonfinite/out-of-domain values before mounting', () => {
  for (const key of ['geoLat', 'geoHeight']) for (const value of [null, '', ' ', 'NaN', 'Infinity', '-Infinity', 'nope']) {
    const params = new URLSearchParams(route.search); if (value === null) params.delete(key); else params.set(key, value);
    const h = harness({ location: { ...route, search: '?' + params } });
    assert.throws(() => h.mount(), RangeError); assert.equal(h.elements.length, 0); assert.equal(h.intervals.length, 0);
  }
  for (const [key, value] of [['geoLat', '90.01'], ['geoLat', '-90.01'], ['geoHeight', '0'], ['geoHeight', '10000001']]) {
    const params = new URLSearchParams(route.search); params.set(key, value);
    assert.throws(() => harness({ location: { ...route, search: '?' + params } }).mount(), RangeError);
  }
  for (const [lat, height] of [[-90, 1], [90, 10000000]]) {
    const params = new URLSearchParams(route.search); params.set('geoLat', lat); params.set('geoHeight', height);
    const h = harness({ location: { ...route, search: '?' + params } }), controller = h.mount();
    h.button('Camera east (.075)').click(); assert.equal(h.applies[0].lat, lat); assert.equal(h.applies[0].height, height);
    controller.dispose();
  }
});

test('explicit coordinate controls use the same controller without a new scene or implicit apply',()=>{
  const h=harness(), controller=h.mount();
  assert.equal(h.applies.length,0);
  for(const [key,value]of [['lat','0'],['lon','0'],['height','200000']])h.find('geographicCameraQA-'+key).value=value;
  h.button('Apply camera coordinates').click();
  assert.deepEqual(h.applies,[{name:'custom',lat:0,lon:0,height:200000}]);
  assert.equal(JSON.parse(h.find('geographicCameraQAStatus').textContent).error,null);
  for(const [key,value]of [['lat','91'],['lat',''],['lon','181'],['height','0'],['height','NaN']]) {
    const input=h.find('geographicCameraQA-'+key),previous=input.value;input.value=value;
    h.button('Apply camera coordinates').click();input.value=previous;
    assert.equal(h.applies.length,1);
    assert.match(JSON.parse(h.find('geographicCameraQAStatus').textContent).error,/Invalid|requires/);
  }
  const late=h.button('Apply camera coordinates').listeners.get('click');
  controller.dispose();late();assert.equal(h.applies.length,1);
});

test('transmission camera route does not require or implicitly enable relief source variants',()=>{
  const search='?scene=earth&transmissionCameraQA=1&geoLat=23&geoHeight=1000';
  const h=harness({location:{hostname:'localhost',search}}),controller=h.mount();
  assert.ok(controller);assert.equal(h.applies.length,0);controller.dispose();
  const withLon=harness({location:{hostname:'localhost',search:search+'&geoLon=0.062'}}),other=withLon.mount();
  assert.equal(withLon.find('geographicCameraQA-lon').value,'0.062');other.dispose();
  for(const location of [{hostname:'airengine.tech',search},{hostname:'localhost',search:search+'&qa='},
    {hostname:'localhost',search:search+'&transmissionCameraQA=1'}])
    assert.equal(harness({location}).mount(),null);
});

test('abort/dispose removes DOM, listeners and timer once; queued callbacks and late clicks are inert', () => {
  const abort = new AbortController(), h = harness({ signal: abort.signal });
  let added = 0, removed = 0;
  const add = abort.signal.addEventListener.bind(abort.signal), remove = abort.signal.removeEventListener.bind(abort.signal);
  abort.signal.addEventListener = (...args) => { added++; return add(...args); };
  abort.signal.removeEventListener = (...args) => { removed++; return remove(...args); };
  const controller = h.mount(), east = h.button('Camera east (.075)'), lateClick = east.listeners.get('click');
  const refresh = h.intervals[0].callback, calls = h.statsCalls;
  abort.abort(); controller.dispose(); controller.dispose();
  assert.equal(h.body.children.length, 0); assert.deepEqual(h.clears, [0]);
  assert.equal(added, 1); assert.equal(removed, 1); assert.equal(east.listeners.size, 0);
  east.click(); lateClick(); refresh();
  assert.equal(h.applies.length, 0); assert.equal(h.statsCalls, calls);
  const second = harness(), ordinary = second.mount(); ordinary.dispose(); ordinary.dispose();
  assert.equal(second.body.children.length, 0); assert.deepEqual(second.clears, [0]);
});

test('pre-aborted install never mounts; abort during initial refresh never starts a timer', () => {
  const before = new AbortController(); before.abort();
  const absent = harness({ signal: before.signal }); assert.equal(absent.mount(), null);
  assert.equal(absent.elements.length, 0); assert.equal(absent.intervals.length, 0); assert.equal(absent.statsCalls, 0);
  const during = new AbortController();
  const h = harness({ signal: during.signal, getStats() { during.abort(); return {}; } });
  const controller = h.mount(); assert.ok(controller); controller.dispose();
  assert.equal(h.body.children.length, 0); assert.equal(h.intervals.length, 0); assert.equal(h.applies.length, 0);
});

test('callback and serialization errors appear in the panel without escaping clicks or intervals', () => {
  const h = harness({ apply() { throw Error('controller rejected'); } }), controller = h.mount();
  assert.doesNotThrow(() => h.button('Camera east (.075)').click());
  assert.match(h.find('geographicCameraQAStatus').textContent, /controller rejected/);
  h.setStats({ cycle: null }); const cycle = {}; cycle.self = cycle; h.setStats(cycle);
  assert.doesNotThrow(() => h.intervals[0].callback());
  assert.match(JSON.parse(h.find('geographicCameraQAStatus').textContent).error, /circular/i);
  controller.dispose();
  const broken = harness({ getStats() { throw 0; } }), other = broken.mount();
  assert.equal(JSON.parse(broken.find('geographicCameraQAStatus').textContent).error, '0'); other.dispose();
  const asyncApply = harness({ apply: () => Promise.resolve() }), final = asyncApply.mount();
  assert.doesNotThrow(() => asyncApply.button('Camera actor (.05)').click());
  assert.match(asyncApply.find('geographicCameraQAStatus').textContent, /apply must be synchronous/); final.dispose();
});

test('missing callbacks/timer/signal dependencies reject before creating UI', () => {
  for (const patch of [{ apply: null }, { getStats: null }, { setIntervalFn: null }, { clearIntervalFn: null }, { signal: {} }]) {
    const h = harness(patch); assert.throws(() => h.mount(), TypeError);
    assert.equal(h.elements.length, 0); assert.equal(h.intervals.length, 0);
  }
});
