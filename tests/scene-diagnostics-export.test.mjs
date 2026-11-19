import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync(new URL('../env/browser/scene-diagnostics.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function fixture() {
  const dom = new JSDOM('<div id="controls"><button id="downloadSceneDiagnostics" disabled></button>'
    + '<p id="sceneDiagnosticsStatus"></p><p id="sceneDiagnosticsPrivacy" class="hint"></p></div>',
  { url: 'https://example.test/private?secret=hidden', runScripts: 'outside-only' });
  const { window } = dom;
  const blobs = [], revoked = [], clicks = [], timers = new Map();
  let requests = 0, timerId = 0, locale = 'en', fail = null;
  window.fetch = window.XMLHttpRequest = window.WebSocket = function () { requests++; throw Error('No network'); };
  window.EngineSettingsLocale = { getLanguage: () => locale };
  window.Blob = Blob;
  window.URL.createObjectURL = blob => {
    if (fail === 'url') throw Error('URL unavailable');
    blobs.push(blob); return `blob:fake-${blobs.length}`;
  };
  window.URL.revokeObjectURL = url => revoked.push(url);
  window.setTimeout = (fn, delay) => { assert.equal(delay, 30000); timers.set(++timerId, fn); return timerId; };
  window.clearTimeout = id => timers.delete(id);
  window.HTMLAnchorElement.prototype.click = function () {
    if (fail === 'click') throw Error('Download unavailable');
    clicks.push({ href: this.href, download: this.download, connected: this.isConnected });
  };
  window.eval(source);
  const document = window.document;
  const button = document.getElementById('downloadSceneDiagnostics');
  const status = document.getElementById('sceneDiagnosticsStatus');
  const controller = new window.AbortController();
  const snapshot = {
    scene: 'rocket', rendererPending: false, visibility: 'visible', focused: true,
    encodedView: { format: 'cpu-f32-u32/v1', scope: 'last view CPU staging, not GPU completion', wordCount: 5,
      words: [0, 0x80000000, 0x7fc01234, 0xffffffff, 0x3f800000] },
    activePipelinePreparation: {
      format: 'air-active-pipeline-preparation/v1',
      scope: 'active bank leaf preparation only; not getReliefSourceStatus target preparation',
      stageDistinction: 'combined-cache', capturedAtMs: 42,
      activeLeafId: 'directLighting', activeLeafOwner: 'direct',
      queued: [{ id: 'atmosphere', label: 'Atmosphere · pipeline', state: 'queued', owner: null,
        queuedAt: 10, startedAt: null, finishedAt: null, queueMs: null, preparationMs: null, durationMs: null, elapsedMs: 32 }],
      preparing: [{ id: 'directLighting', label: 'Direct · pipeline', state: 'preparing', owner: 'direct',
        queuedAt: 1, startedAt: 4, finishedAt: null, queueMs: 3, preparationMs: null, durationMs: null, elapsedMs: 38 }],
      terminal: [{ id: 'trace', label: 'Trace · pipeline', state: 'ready', owner: null,
        queuedAt: 0, startedAt: 0, finishedAt: 1, queueMs: 0, preparationMs: 1, durationMs: 1, elapsedMs: 1 }],
    },
    renderer: { core: { ready: true }, reflections: { pending: true }, gpuTiming: { enabled: false } },
    uiControls: { shadowMethod: 2.75, headlamp: false },
    framePerformance: { frames: 7, medianMs: 16.5 },
    assets: ['/dist/app.abcdef.js?token=secret', 'https://cdn.test/dist/character.123456.js#private'],
    pageURL: 'https://example.test/private?secret=hidden', query: 'secret=hidden',
  };
  let captures = 0;
  const bind = (capture = () => { captures++; return snapshot; }, signal = controller.signal) =>
    window.EngineSceneDiagnostics.bind({ button, status, capture, signal });
  return { window, document, button, status, controller, snapshot, bind, blobs, revoked, clicks, timers,
    get captures() { return captures; }, get requests() { return requests; },
    fail(value) { fail = value; },
    language(value) {
      locale = value;
      document.getElementById('controls').dispatchEvent(new window.Event('air:settings-language'));
    },
    expire() { for (const fn of [...timers.values()]) fn(); },
    close() { controller.abort(); dom.window.close(); },
  };
}

test('markup keeps diagnostics in Backend and defer-loads the isolated helper before app', () => {
  const start = html.indexOf('<legend>Backend</legend>');
  const fieldset = html.slice(start, html.indexOf('</fieldset>', start));
  assert.match(fieldset, /id="downloadSceneDiagnostics" disabled/);
  assert.match(fieldset, /id="sceneDiagnosticsStatus" role="status" aria-live="polite"/);
  assert.match(fieldset, /id="sceneDiagnosticsPrivacy" class="hint"/);
  const helper = html.indexOf('<script src="env/browser/scene-diagnostics.js" defer></script>');
  assert.ok(helper > 0 && helper < html.indexOf('<script src="env/browser/app.js'));
});

test('bind is inert; explicit click exports versioned values, raw u32 bits and no page URL/query', async t => {
  const f = fixture(); t.after(() => f.close());
  const before = JSON.stringify(f.snapshot);
  f.bind();
  assert.equal(f.requests, 0);
  assert.equal(f.captures, 0);
  assert.equal(f.blobs.length, 0);
  assert.equal(f.timers.size, 0);
  assert.match(f.status.textContent, /not GPU readback or completion/);
  f.button.click();
  assert.equal(f.captures, 1);
  assert.equal(f.requests, 0);
  assert.equal(f.blobs[0].type, 'application/json');
  const text = await f.blobs[0].text();
  const report = JSON.parse(text);
  assert.equal(report.format, 'air-scene-diagnostics');
  assert.equal(report.version, 1);
  assert.equal(new Date(report.timestamp).toISOString(), report.timestamp);
  for (const key of ['scene', 'rendererPending', 'visibility', 'focused', 'encodedView', 'activePipelinePreparation', 'renderer', 'uiControls', 'framePerformance']) {
    assert.deepEqual(report[key], f.snapshot[key], key);
  }
  assert.deepEqual(report.assets, ['/dist/app.abcdef.js', '/dist/character.123456.js']);
  assert.doesNotMatch(text, /secret|pageURL|"query"|example\.test|cdn\.test|fn main|@compute|shaderSource/i);
  assert.match(report.notes.join(' '), /CPU staging.*NOT GPU readback/);
  assert.match(report.notes.join(' '), /uiControls may differ.*profiling may be off/);
  assert.match(report.notes.join(' '), /activePipelinePreparation.*active-bank/);
  assert.equal(JSON.stringify(f.snapshot), before);
  assert.equal(f.clicks.length, 1);
  assert.equal(f.clicks[0].connected, true);
  assert.match(f.clicks[0].download, /^air-scene-diagnostics-.*\.json$/);
  assert.equal(f.document.querySelectorAll('a').length, 0);
  assert.deepEqual(f.revoked, []);
  assert.equal(f.timers.size, 1);
  f.expire();
  assert.deepEqual(f.revoked, ['blob:fake-1']);
  assert.equal(f.timers.size, 0);
});

test('repeat click, rebind, abort and idempotent dispose retire all resources and listeners', t => {
  const f = fixture(); t.after(() => f.close());
  const first = f.bind();
  f.button.click(); f.button.click();
  assert.equal(f.captures, 2);
  assert.deepEqual(f.revoked, ['blob:fake-1']);
  assert.equal(f.timers.size, 1);
  const second = f.bind();
  assert.deepEqual(f.revoked, ['blob:fake-1', 'blob:fake-2']);
  assert.equal(f.timers.size, 0);
  first();
  assert.equal(f.button.disabled, false);
  f.button.click();
  assert.equal(f.captures, 3);
  f.controller.abort(); second(); second();
  assert.equal(f.button.disabled, true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.revoked.length, 3);
  f.button.dispatchEvent(new f.window.Event('click'));
  assert.equal(f.captures, 3);
  f.bind();
  f.button.dispatchEvent(new f.window.Event('click'));
  assert.equal(f.captures, 3);
});

test('disposal without an AbortSignal removes the click listener', t => {
  const f = fixture(); t.after(() => f.close());
  const dispose = f.bind(() => f.snapshot, null);
  f.button.click(); dispose();
  assert.equal(f.timers.size, 0);
  assert.equal(f.revoked.length, 1);
  f.button.dispatchEvent(new f.window.Event('click'));
  assert.equal(f.blobs.length, 1);
});

test('capture failures, invalid words, cycles, oversized JSON and UTF-8 are contained', t => {
  const f = fixture(); t.after(() => f.close());
  const cycle = {}; cycle.self = cycle;
  const cases = [
    () => { throw Error('private capture error'); },
    () => null,
    () => ({ ...f.snapshot, encodedView: { ...f.snapshot.encodedView, words: [-1, 0, 0, 0, 0] } }),
    () => ({ ...f.snapshot, encodedView: { ...f.snapshot.encodedView, wordCount: 4 } }),
    () => ({ ...f.snapshot, activePipelinePreparation: { ...f.snapshot.activePipelinePreparation, activeLeafId: 'other' } }),
    () => ({ ...f.snapshot, activePipelinePreparation: { ...f.snapshot.activePipelinePreparation,
      preparing: [{ ...f.snapshot.activePipelinePreparation.preparing[0], id: 'x'.repeat(81) }] } }),
    () => ({ ...f.snapshot, activePipelinePreparation: { ...f.snapshot.activePipelinePreparation,
      terminal: Array.from({ length: 33 }, (_, i) => ({ ...f.snapshot.activePipelinePreparation.terminal[0], id: `p${i}` })) } }),
    () => ({ ...f.snapshot, renderer: cycle }),
    () => ({ ...f.snapshot, uiControls: { value: 'a'.repeat(256 * 1024) } }),
    () => ({ ...f.snapshot, uiControls: { value: '\u0436'.repeat(140 * 1024) } }),
  ];
  for (const capture of cases) {
    f.bind(capture);
    assert.doesNotThrow(() => f.button.click());
    assert.match(f.status.textContent, /could not be exported/);
    assert.doesNotMatch(f.status.textContent, /private capture error/);
    assert.equal(f.blobs.length, 0);
    assert.equal(f.timers.size, 0);
    assert.equal(f.document.querySelectorAll('a').length, 0);
  }
  f.bind(); f.button.click();
  assert.equal(f.blobs.length, 1);
});

test('URL and anchor errors clean up and allow a subsequent successful export', t => {
  const f = fixture(); t.after(() => f.close());
  f.bind();
  for (const failure of ['url', 'click']) {
    f.fail(failure); f.button.click();
    assert.match(f.status.textContent, /could not be exported/);
    assert.equal(f.timers.size, 0);
    assert.equal(f.document.querySelectorAll('a').length, 0);
  }
  assert.deepEqual(f.revoked, ['blob:fake-1']);
  f.fail(null); f.button.click();
  assert.equal(f.clicks.length, 1);
  assert.match(f.status.textContent, /Download requested/);
});

test('null CPU staging and absent profiling remain honest; locale follows the settings event', async t => {
  const f = fixture(); t.after(() => f.close());
  f.bind(() => ({ scene: 'lab', encodedView: null, activePipelinePreparation: null }));
  f.language('ru');
  assert.equal(f.button.textContent, 'Скачать диагностику сцены');
  assert.match(f.document.getElementById('sceneDiagnosticsPrivacy').textContent, /Локальный JSON/);
  assert.match(f.status.textContent, /Только данные CPU/);
  f.button.click();
  const report = JSON.parse(await f.blobs[0].text());
  assert.equal(report.encodedView, null);
  assert.equal(report.activePipelinePreparation, null);
  assert.equal(report.framePerformance, null);
  assert.deepEqual(report.assets, []);
  f.language('en');
  assert.match(f.button.textContent, /Download scene diagnostics/);
  assert.match(f.status.textContent, /Download requested/);
});

test('synchronous capture reentry and abort during capture cannot leak an export', t => {
  const f = fixture(); t.after(() => f.close());
  let calls = 0;
  f.bind(() => { calls++; f.button.click(); return f.snapshot; });
  f.button.click();
  assert.equal(calls, 1);
  assert.equal(f.blobs.length, 1);
  f.bind(() => { f.controller.abort(); return f.snapshot; });
  f.button.click();
  assert.equal(f.blobs.length, 1);
  assert.equal(f.revoked.length, 1);
  assert.equal(f.timers.size, 0);
});
