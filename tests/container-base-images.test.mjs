import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('external container bases are immutable while internal stages retain ordinary references', () => {
  for (const name of ['Dockerfile', 'Dockerfile.world-data']) {
    const text = readFileSync(new URL('../' + name, import.meta.url), 'utf8');
    const stages = new Set();
    let count = 0;
    for (const line of text.split(/\r?\n/)) {
      const match = /^FROM (\S+)(?: AS (\S+))?$/.exec(line);
      if (!match) continue;
      count++;
      const [, base, stage] = match;
      if (!stages.has(base)) assert.match(base, /^[a-z0-9./_-]+:[a-z0-9._-]+@sha256:[a-f0-9]{64}$/,
        `${name}: floating external base invalidates expensive geographic preparation`);
      if (stage) stages.add(stage);
    }
    assert.ok(count > 0, `${name}: missing container base`);
  }
});
