import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function host(create, wait) {
  const window = {};
  vm.runInNewContext(read('../env/browser/web-host.js'), { window });
  return window.EngineBrowserHost.createSceneHost(create, wait);
}
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('scene host starts fresh scopes only after retirement and shares duplicate admission', async () => {
  const drain = deferred();
  const scopes = [];
  const api = host(() => {
    const scope = { mode: `scene${scopes.length}`, closed: false };
    scopes.push(scope);
    return scope;
  }, () => drain.promise);
  const first = api.start();
  assert.equal(api.start(), first);
  await Promise.resolve();
  assert.equal(scopes.length, 0);
  drain.resolve();
  await first;
  await api.start();
  assert.equal(scopes.length, 1);
  scopes[0].closed = true;
  await api.start();
  assert.equal(scopes.length, 2);
  assert.notEqual(scopes[0], scopes[1]);
});

test('closing during asynchronous boot queues the next fresh owner rather than losing selection', async () => {
  const boot = deferred();
  const scopes = [];
  const entered = deferred();
  const api = host(() => {
    const scope = { mode: 'scene', closed: false, ready: scopes.length ? undefined : boot.promise };
    scopes.push(scope); entered.resolve(); return scope;
  });
  const first = api.start();
  await entered.promise;
  scopes[0].closed = true;
  const next = api.start();
  assert.equal(scopes.length, 1);
  boot.resolve();
  await Promise.all([first, next]);
  assert.equal(scopes.length, 2);
});

test('cancelled queued entry and failed creation do not latch admission', async () => {
  let attempts = 0;
  const api = host(() => { attempts++; if (attempts === 1) throw Error('startup failure');
    return { mode: 'lab-room', closed: false }; });
  assert.equal((await api.start({ canStart: () => false })).mode, 'cancelled');
  assert.equal(attempts, 0);
  await assert.rejects(api.start(), /startup failure/);
  assert.equal((await api.start()).mode, 'lab-room');
  assert.equal(attempts, 2);
});

test('actual menu scope after DOM ready has no renderer or profiling allocation', () => {
  const app = read('../env/browser/app.js');
  const prefix = app.slice(0, app.indexOf('const ACTIVE_SCENE = selectedScene;'));
  let shows = 0;
  const context = { URLSearchParams, Set, location: { search: '?framePerf=1', hostname: 'localhost' },
    sessionStorage: { getItem: () => null },
    document: { readyState: 'complete', body: { classList: { add() {} } },
      addEventListener() { assert.fail('menu waited for an already-fired DOM event'); } },
    window: { EngineSceneMenu: { show() { shows++; } },
      EngineFramePerf: { createFramePerfSession() { assert.fail('menu allocated metrics owner'); } },
      createRHI() { assert.fail('menu allocated renderer'); } } };
  vm.runInNewContext(`${prefix}\nthrow Error('menu fell through');\n}\ncreateSceneScope();\ncreateSceneScope();\n})();`, context);
  assert.equal(shows, 2);
  assert.match(app, /window\.EngineBrowserSceneHost = window\.EngineBrowserHost\.createSceneHost/);
  assert.match(app, /if \(bootPromise\) window\.EngineSceneMenu\?\.trackTeardown\(bootPromise\)/);
  assert.match(app, /framePerf\?\.dispose\?\.\(\)/);
});
