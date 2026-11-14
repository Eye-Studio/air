import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../env/browser/diagnostic-clock.js', import.meta.url), 'utf8');
const context = { window: {}, URLSearchParams, Date };
vm.runInNewContext(source, context);
const read = context.window.EngineDiagnosticClock.read;
const instant = '2026-11-14T01:53:16.000Z';
const search = `?framePerf=1&worldTime=${encodeURIComponent(instant)}`;

test('fixed UTC clock is explicit, immutable and restricted to local profiling', () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    const clock = read({ hostname, search });
    assert.equal(clock.timestampMs, Date.parse(instant));
    assert.equal(clock.utcISO, instant);
    assert.equal(clock.paused, true);
    assert.ok(Object.isFrozen(clock));
  }
  assert.equal(read({ hostname: 'airengine.tech', search }), null);
  for (const query of ['', '?framePerf=1', `?worldTime=${instant}`,
    `${search}&framePerf=1`, `${search}&worldTime=${instant}`]) {
    assert.equal(read({ hostname: 'localhost', search: query }), null);
  }
});

test('ambiguous, normalized invalid and non-UTC dates cannot be admitted', () => {
  for (const value of ['2026-02-30T00:00:00.000Z', '2026-11-14T00:00:00Z',
    '2026-11-14T03:00:00.000+03:00', 'invalid', 'Infinity']) {
    assert.equal(read({ hostname: 'localhost', search: `?framePerf=1&worldTime=${encodeURIComponent(value)}` }), null);
  }
});

test('host freezes only world-date advancement and records clock provenance', async () => {
  const app = await readFile(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(dt > 0 && !diagnosticClock\) \{\s*timeScale = expApproach/);
  assert.match(app, /const diagnosticClock = precisionQA \? null : window\.EngineDiagnosticClock\?\.read/);
  assert.match(app, /worldClock: \{ mode: diagnosticClock \? 'fixed-qa'/);
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('env/browser/diagnostic-clock.js') < html.indexOf('env/browser/app.js'));
});
