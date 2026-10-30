import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createQueuedReliefCheckEntry } from '../tools/candidates/queued-relief-check-entry.mjs';
import { buildResumableReliefFixture } from '../tools/resumable-relief-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const entry = createQueuedReliefCheckEntry();

test('generator is pure, explicit and adds only a workgroup-local queue', () => {
  assert.equal(createQueuedReliefCheckEntry(), entry);
  const module = readFileSync(new URL('../tools/candidates/queued-relief-check-entry.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(module, /\bimport\b|\bfetch\b|\bprocess\b|\bwindow\b|\bdocument\b/);
  assert.doesNotMatch(entry, /@group|@binding|var<storage|struct RayCase/);
  assert.equal((entry.match(/\bfn /g) || []).length, 1);
  assert.match(entry, /var<workgroup> queuedReliefNext: atomic<u32>/);
  assert.match(entry, /@workgroup_size\(64\)/);
  assert.match(entry, /let start = group\.x \* 256u/);
  assert.match(entry, /let end = min\(arrayLength\(&cases\), start \+ 256u\)/);
  assert.equal((entry.match(/atomicAdd\(&queuedReliefNext, 1u\)/g) || []).length, 2);
});

test('one uniform barrier precedes all bounds exits and no barrier occurs in the divergent loop', () => {
  assert.equal((entry.match(/workgroupBarrier\(\)/g) || []).length, 1);
  const barrier = entry.indexOf('workgroupBarrier();');
  assert.match(entry.slice(0, barrier), /if \(lane == 0u\) \{ atomicStore\(&queuedReliefNext, 0u\); \}\s*$/);
  assert.doesNotMatch(entry.slice(0, barrier), /\breturn\b|\bbreak\b|arrayLength/);
  assert.ok(barrier < entry.indexOf('if (index >= end)'));
  assert.doesNotMatch(entry.slice(entry.indexOf('  loop {')), /Barrier/);
});

test('every claim resets instrumentation, advances once per turn and preserves immediate terminal results', () => {
  assert.match(entry, /queryCount = 0u;\s*advanceCount = 0u;\s*stateCursor = beginGlobalReliefTrace\(ro, rd, 0\.01, 40000\.0\)/);
  assert.equal((entry.match(/advanceGlobalReliefTrace\(/g) || []).length, 1);
  assert.match(entry, /if \(stateCursor\.status == 0u\) \{\s*stateCursor = advanceGlobalReliefTrace\(stateCursor, ro, rd\);\s*\}/);
  assert.match(entry, /stateCursor\.status != 0u \|\| cases\[index\]\.origin\.w == 0\.0/);
  assert.equal((entry.match(/origin\.w/g) || []).length, 1, 'normal quanta do not affect scheduling');
  assert.match(entry, /results\[index\] = vec4f\(stateCursor\.result, f32\(queryCount\), f32\(advanceCount\), 1234\.0\)/);
  assert.match(entry, /results\[index\][\s\S]*?index = start \+ atomicAdd[\s\S]*?hasJob = false/);
});

function random(seed) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
}

// CPU ownership model, not WGSL execution, subgroup mapping or a timing model.
function queueOracle(durations, controls, rng) {
  const writes = Array.from({ length: durations.length }, () => []);
  for (let start = 0; start < Math.max(1, durations.length); start += 256) {
    const end = Math.min(durations.length, start + 256);
    let counter = 0;
    const claim = () => start + counter++;
    const lanes = Array.from({ length: 64 }, () => ({ index: claim(), job: null, retired: false }));
    let turns = 0;
    while (lanes.some(lane => !lane.retired)) {
      assert.ok(++turns <= 256 * 1026, 'finite workgroup drain');
      const order = Array.from({ length: 64 }, (_, i) => i);
      for (let i = 63; i > 0; i--) {
        const j = rng() % (i + 1); [order[i], order[j]] = [order[j], order[i]];
      }
      for (const laneId of order) {
        const lane = lanes[laneId];
        if (lane.retired) continue;
        if (lane.job === null) {
          if (lane.index >= end) { lane.retired = true; continue; }
          assert.ok(lane.index >= start && lane.index < end);
          lane.job = { queryCount: 1, advanceCount: 0, terminal: durations[lane.index] === 0 };
        }
        const job = lane.job;
        if (!job.terminal) {
          job.advanceCount++; job.queryCount++;
          job.terminal = job.advanceCount === durations[lane.index];
        }
        if (job.terminal || controls[lane.index]) {
          writes[lane.index].push({ ...job, result: job.terminal ? lane.index + 0.125 : -1 });
          lane.index = claim(); lane.job = null;
        }
      }
    }
  }
  return writes;
}

test('CPU queue ownership oracle covers empty/partial regions and randomized lane completion', () => {
  for (const count of [0, 1, 63, 64, 65, 255, 256, 257, 1440]) for (let seed = 1; seed <= 12; seed++) {
    const rng = random(seed);
    const durations = Array.from({ length: count }, (_, i) => i % 31 === 0 ? 0 : i % 29 === 0 ? 1024 : 1 + rng() % 80);
    for (const control of [false, true, 'mixed']) {
      const controls = durations.map((_, i) => control === 'mixed' ? i % 5 === 0 : control);
      const writes = queueOracle(durations, controls, rng);
      assert.equal(writes.length, count);
      for (let i = 0; i < count; i++) {
        assert.equal(writes[i].length, 1, `size ${count}, seed ${seed}, index ${i}`);
        const expectedAdvances = controls[i] ? Math.min(1, durations[i]) : durations[i];
        assert.equal(writes[i][0].advanceCount, expectedAdvances);
        assert.equal(writes[i][0].queryCount, expectedAdvances + 1, 'instrumentation resets per job');
        assert.equal(writes[i][0].result, controls[i] && durations[i] > 1 ? -1 : i + 0.125);
      }
    }
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('full existing fixture with replaced entry and attribute passes Naga only', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, async () => {
  const fixture = await buildResumableReliefFixture();
  const { builder } = await loadRayTransport('specular');
  const candidate = fixture.sources[1];
  const range = builder.functionRange(candidate, 'checkMain');
  const attribute = candidate.lastIndexOf('@compute', range.start);
  assert.ok(attribute >= 0);
  assert.match(candidate.slice(attribute, range.start), /^@compute @workgroup_size\(32\)\s*$/);
  const source = candidate.slice(0, attribute) + entry + candidate.slice(range.end);
  assert.equal(source.slice(0, attribute), candidate.slice(0, attribute));
  assert.equal((source.match(/fn checkMain\(/g) || []).length, 1);
  assert.equal((source.match(/@compute/g) || []).length, 1);
  assert.match(source, /queryCount\+\+/); assert.match(source, /advanceCount\+\+/);
  const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
