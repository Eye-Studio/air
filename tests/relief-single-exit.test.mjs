import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reliefSingleExit } from '../tools/candidates/relief-single-exit.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { stagePipelineCpuQa } from '../tools/stage-pipeline-cpu-qa.mjs';

const source = JSON.parse(readFileSync(new URL('../docs/evidence/star-hash-20261105-records.json', import.meta.url))).plan.skyOriginalSource;
const loaded = await loadRayTransport('specular');
const range = loaded.window.EngineWgslModuleSelector.functionRange;

test('compiler staging rejects unknown candidate before file or GPU access', async () => {
  await assert.rejects(stagePipelineCpuQa('absent', 'absent', 'surprise'), /Unknown explicit/);
});

test('single-exit candidate changes only pinned root control flow and preserves query arithmetic', () => {
  const a = range(source, 'intersectGlobalReliefDistance'), candidate = reliefSingleExit(source);
  const b = range(candidate, 'intersectGlobalReliefDistance');
  assert.equal(source.slice(0, a.start), candidate.slice(0, b.start));
  assert.equal(source.slice(a.end), candidate.slice(b.end));
  const loop = '  for (var i = 0; i < stepLimit; i = i + 1) {\n';
  const prefix = a.text.slice(0, a.text.indexOf(loop));
  assert.ok(b.text.startsWith(prefix));
  const begin = a.text.indexOf(loop) + loop.length;
  const end = a.text.indexOf('    if (!retryConservative', begin);
  assert.ok(b.text.includes(a.text.slice(begin, end)));
  assert.equal((b.text.match(/globalReliefTraceSample\(/g) ?? []).length, 2);
  const body = b.text.slice(b.text.indexOf('  for (var i'));
  assert.equal((body.match(/\breturn\b/g) ?? []).length, 1);
  assert.doesNotMatch(body, /\b(?:break|continue)\b/);
  for (const expression of ['abs(fNext) <= tol', 'f * fNext <= 0.0',
    't - f * (tNext - t) / denom', 'clamp(tHit, tEnter, tExit)', 'tNext >= tExit - 1.0e-12'])
    assert.ok(b.text.includes(expression));
  assert.throws(() => reliefSingleExit(candidate), /Fresh/);
  assert.throws(() => reliefSingleExit(source.replace('let stepLimit = 1024;', 'let stepLimit = 1023;')), /drift/);
  assert.throws(() => reliefSingleExit(source + '\n' + a.text), /one/);
});

test('retry, terminal priority, state updates and iteration consumption agree for all branch sequences', () => {
  // Control-flow model only, not WGSL f32/root or GPU output certification.
  const original = events => {
    let retry = false, advances = 0; const seen = [];
    for (const e of events) {
      seen.push([e, retry]);
      if (!retry && (e & 1)) { retry = true; continue; }
      retry = false;
      if (e & 2) return { result: 'tolerance', advances, seen };
      if (e & 4) return { result: 'bracket', advances, seen };
      if (e & 8) return { result: 'miss', advances, seen };
      advances++;
    }
    return { result: 'miss', advances, seen };
  };
  const structured = events => {
    let retry = false, advances = 0, done = false, result = 'miss'; const seen = [];
    for (let i = 0; i < events.length && !done; i++) {
      const e = events[i]; seen.push([e, retry]);
      if (!retry && (e & 1)) retry = true;
      else {
        retry = false;
        if (e & 2) { result = 'tolerance'; done = true; }
        else if (e & 4) { result = 'bracket'; done = true; }
        else if (e & 8) done = true;
        else advances++;
      }
    }
    return { result, advances, seen };
  };
  for (let n = 0; n < 65536; n++) {
    const events = [n & 15, n >> 4 & 15, n >> 8 & 15, n >> 12 & 15];
    assert.deepEqual(structured(events), original(events));
  }
});
