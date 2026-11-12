import assert from 'node:assert/strict';

/** Explicit QA only: observe the real comparison owner's inputs, not presentation. */
export function createAerialRgbRhiCapture({ window, save }) {
  const original = window.EngineHDRPairStats;
  assert.equal(typeof original?.analyze, 'function'); assert.equal(typeof save, 'function');
  const states = [], names = new Set(); let active = null;
  window.EngineHDRPairStats = Object.freeze({ ...original, analyze(input) {
    assert.ok(active, 'Unexpected comparison outside the owned capture');
    active.observations++;
    assert.equal(active.observations, 1, 'One real same-frame pair per state');
    // Detach before asynchronous persistence; mapping buffers are owned elsewhere.
    const baseline = Buffer.from(input.baseline), candidate = Buffer.from(input.candidate);
    for (const [kind, bytes] of [['baseline', baseline], ['candidate', candidate]]) {
      const name = `aerial-${active.name}-${kind}.hdr.bin`;
      const pending = Promise.resolve().then(() => save(name, bytes));
      pending.catch(() => {}); // The synchronous analyzer cannot await persistence.
      active.writes.push(pending);
    }
    return original.analyze(input);
  } });
  return Object.freeze({
    async capture(name, rhi, draw) {
      assert.match(name, /^[a-z0-9-]+$/); assert.ok(!active && !names.has(name));
      names.add(name); active = { name, observations: 0, writes: [] };
      let result, failed = false, failure;
      try {
        const pending = rhi.requestAerialFieldComparison(); pending.catch(() => {});
        await draw(); result = await pending; assert.equal(active.observations, 1);
      } catch (error) { failed = true; failure = error; }
      const persisted = await Promise.allSettled(active.writes); active = null;
      const failures = persisted.filter(value => value.status === 'rejected').map(value => value.reason);
      if (failed && !failures.length) throw failure;
      if (failed || failures.length) throw new AggregateError(failed ? [failure, ...failures] : failures, 'Aerial capture/retention failed');
      const state = { name, ...result };
      states.push(state); await save(`aerial-${name}.json`, state);
      return state;
    },
    async finish() {
      assert.ok(!active);
      const result = { scope: 'Same-frame stored HDR only; comparison frames are NOT performance evidence',
        expectedStates: 12, states: [...states],
        passed: states.length === 12 && states.every(state => state.analysis.status === 'PASS') };
      await save('aerial-rgb-hdr.json', result); return result;
    },
    restore() { assert.ok(!active); window.EngineHDRPairStats = original; },
  });
}
