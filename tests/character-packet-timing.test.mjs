import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const presenterUrl = new URL('../env/browser/presenter.js', import.meta.url);
const phases = [
  ['shadowBvhMs', 'cpuShadowBvh', 'CPU shadow BVH subset ms'],
  ['rayMeshMs', 'cpuRayMesh', 'CPU ray mesh subset ms'],
  ['shadowGpuInputMs', 'cpuShadowGpuInput', 'CPU shadow GPU input subset ms'],
];

function loadPerf() {
  const context = vm.createContext({ window: {}, performance: { now: () => 1000 } });
  vm.runInContext(readFileSync(presenterUrl, 'utf8'), context, {
    filename: presenterUrl.pathname,
  });
  return context.window.EngineFramePerf;
}

function assertSummary(stat, count, median, p95) {
  assert.ok(stat, 'snapshot must expose the subset summary');
  assert.equal(stat.count, count);
  if (count === 0) {
    assert.ok(Number.isNaN(stat.median), 'empty median must not invent zero');
    assert.ok(Number.isNaN(stat.p95), 'empty p95 must not invent zero');
  } else {
    assert.equal(stat.median, median);
    assert.ok(Math.abs(stat.p95 - p95) <= 1e-12, `${stat.p95} != ${p95}`);
  }
}

test('character packet subsets have exact independent summaries', () => {
  const session = loadPerf().createFramePerfSession();
  session.noteCpuFrame({ shadowBvhMs: 9 }, 10);
  session.noteCpuFrame({ rayMeshMs: 100 }, 20);
  session.noteCpuFrame({ shadowBvhMs: 1, rayMeshMs: 20 }, 30);
  session.noteCpuFrame({ shadowBvhMs: 5 }, 40);
  const snapshot = session.snapshot();
  assertSummary(snapshot.cpuShadowBvh, 3, 5, 8.6);
  assertSummary(snapshot.cpuRayMesh, 2, 60, 96);
  assert.equal(snapshot.cpuFrameCount, 4);
  assertSummary(session.snapshot().cpuShadowBvh, 3, 5, 8.6);
});

for (const [sampleKey, snapshotKey, label] of phases) {
  test(`${sampleKey} ignores absent and invalid samples without advancing its ring`, () => {
    const session = loadPerf().createFramePerfSession({ capacity: 1 });
    const invalid = [undefined, null, NaN, Infinity, -Infinity, -1, '0', '', false,
      true, {}, [], new Number(2)];
    session.noteCpuFrame({}, 1);
    for (const value of invalid) session.noteCpuFrame({ [sampleKey]: value }, 2);
    assertSummary(session.snapshot()[snapshotKey], 0);
    assert.ok(!session.formatPanel(session.snapshot()).includes(label));

    for (let value = 1; value <= 8; value++) {
      session.noteCpuFrame({ [sampleKey]: value }, 10 + value);
    }
    for (const value of invalid) session.noteCpuFrame({ [sampleKey]: value }, 30);
    for (let i = 0; i < 16; i++) session.noteCpuFrame({}, 40 + i);
    assertSummary(session.snapshot()[snapshotKey], 8, 4.5, 7.65);
    session.noteCpuFrame({ [sampleKey]: 0 }, 60);
    assertSummary(session.snapshot()[snapshotKey], 8, 4.5, 7.65);
    session.noteCpuFrame({ [sampleKey]: 9 }, 70);
    assertSummary(session.snapshot()[snapshotKey], 8, 5.5, 8.65);
  });
}

test('subset rings roll independently with a minimum capacity of eight', () => {
  const session = loadPerf().createFramePerfSession({ capacity: 2 });
  session.noteCpuFrame({ rayMeshMs: 100 }, 1);
  session.noteCpuFrame({ rayMeshMs: 200 }, 2);
  for (let value = 1; value <= 10; value++) {
    session.noteCpuFrame({ shadowBvhMs: value }, 10 + value);
  }
  assertSummary(session.snapshot().cpuShadowBvh, 8, 6.5, 9.65);
  assertSummary(session.snapshot().cpuRayMesh, 2, 150, 195);
  for (let value = 1; value <= 9; value++) {
    session.noteCpuFrame({ rayMeshMs: value * 10 }, 30 + value);
  }
  assertSummary(session.snapshot().cpuRayMesh, 8, 55, 86.5);
  assertSummary(session.snapshot().cpuShadowBvh, 8, 6.5, 9.65);
});

test('subset costs do not change or invent CPU total and packet samples', () => {
  const perf = loadPerf();
  const control = perf.createFramePerfSession({ capacity: 8 });
  const measured = perf.createFramePerfSession({ capacity: 8 });
  for (let i = 1; i <= 10; i++) {
    const sample = { totalMs: i * 20, packetMs: i * 10, simMs: i, presentMs: 2 };
    control.noteCpuFrame(sample, i * 100);
    measured.noteCpuFrame({ ...sample, shadowBvhMs: i * 3, rayMeshMs: i * 2 }, i * 100);
  }
  measured.noteCpuFrame({ shadowBvhMs: 1000, rayMeshMs: 2000 }, 1100);
  for (const key of ['cpuTotal', 'cpuPacket', 'cpuSim', 'cpuPresent']) {
    const expected = control.snapshot()[key];
    assertSummary(measured.snapshot()[key], expected.count, expected.median, expected.p95);
  }
  assertSummary(measured.snapshot().cpuTotal, 8, 130, 193);
  assertSummary(measured.snapshot().cpuPacket, 8, 65, 96.5);
  const subsetsOnly = perf.createFramePerfSession();
  subsetsOnly.noteCpuFrame({ shadowBvhMs: 1, rayMeshMs: 2 }, 1);
  assertSummary(subsetsOnly.snapshot().cpuTotal, 0);
  assertSummary(subsetsOnly.snapshot().cpuPacket, 0);
});

test('resetting character phases discards stale producer samples without changing totals', () => {
  const session = loadPerf().createFramePerfSession();
  session.noteCpuFrame({ totalMs: 9, packetMs: 4, shadowBvhMs: 3,
    rayMeshMs: 1, shadowGpuInputMs: 0.1 }, 1);
  session.resetCharacterPhases();
  for (const [, key] of phases) assertSummary(session.snapshot()[key], 0);
  assertSummary(session.snapshot().cpuTotal, 1, 9, 9);
  assertSummary(session.snapshot().cpuPacket, 1, 4, 4);
  session.noteCpuFrame({ shadowGpuInputMs: 0 }, 2);
  assertSummary(session.snapshot().cpuShadowGpuInput, 1, 0, 0);
  assertSummary(session.snapshot().cpuShadowBvh, 0);
});

test('panel emits only sampled subset labels, including a genuine zero sample', () => {
  const perf = loadPerf();
  for (const [sampleKey, snapshotKey, label] of phases) {
    const session = perf.createFramePerfSession({ panelIntervalMs: 0 });
    const elements = [];
    const doc = {
      visibilityState: 'visible',
      hasFocus: () => true,
      body: { appendChild: (el) => elements.push(el) },
      createElement: () => ({ style: {}, setAttribute() {}, textContent: '' }),
    };
    session.noteCpuFrame({}, 1, doc);
    assert.equal(elements.length, 1);
    for (const [, , phaseLabel] of phases) {
      assert.ok(!elements[0].textContent.includes(phaseLabel));
    }
    // Also cover older callers that omit the optional snapshot fields entirely.
    const legacy = { ...session.snapshot() };
    delete legacy.cpuShadowBvh;
    delete legacy.cpuRayMesh;
    delete legacy.cpuShadowGpuInput;
    for (const [, , phaseLabel] of phases) {
      assert.ok(!perf.formatFramePerfPanel(legacy).includes(phaseLabel));
    }
    session.noteCpuFrame({ [sampleKey]: 0 }, 2, doc);
    assertSummary(session.snapshot()[snapshotKey], 1, 0, 0);
    assert.ok(elements[0].textContent.includes(`${label}  med=0.00 p95=0.00 n=1`));
    const otherLabel = phases.find(([key]) => key !== sampleKey)[2];
    assert.ok(!elements[0].textContent.includes(otherLabel));
    session.noteCpuFrame({ shadowBvhMs: 3, rayMeshMs: 7, shadowGpuInputMs: 0.1 }, 3, doc);
    for (const [, , phaseLabel] of phases) {
      assert.equal(elements[0].textContent.split(phaseLabel).length - 1, 1);
    }
  }
});
