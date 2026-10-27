import test from 'node:test';
import assert from 'node:assert/strict';
import { createSwissimageFetch } from '../tools/swissimage-fetch.mjs';

test('concurrent demand uses paced serial starts without retrying failures', async () => {
  let time = 0;
  const starts = [];
  const fetch = createSwissimageFetch({
    now: () => time,
    wait: async (ms) => {
      time += ms;
    },
    fetchPort: async (url) => {
      starts.push(time);
      if (url === 'bad') throw Error('offline');
      return url;
    },
  });
  const results = await Promise.allSettled([fetch('one'), fetch('bad'), fetch('three')]);
  assert.deepEqual(starts, [0, 2000, 4000]);
  assert.equal(results[1].status, 'rejected');
  assert.equal(results[2].value, 'three');
});

test('queued cancellation does not start IO or consume the next slot', async () => {
  let time = 0;
  const starts = [];
  const controller = new AbortController();
  const fetch = createSwissimageFetch({
    now: () => time,
    wait: async (ms) => {
      time += ms;
      controller.abort(Error('left'));
    },
    fetchPort: async (url) => {
      starts.push(time);
      return url;
    },
  });
  await fetch('one');
  await assert.rejects(fetch('two', { signal: controller.signal }), /left/);
  await fetch('three');
  assert.deepEqual(starts, [0, 2000]);
});

test('actual timer wait is abortable before the next provider request', async () => {
  let calls = 0;
  const fetch = createSwissimageFetch({
    fetchPort: async () => {
      calls++;
    },
  });
  await fetch('one');
  const controller = new AbortController();
  const pending = fetch('two', { signal: controller.signal });
  setTimeout(() => controller.abort(Error('cancelled')), 5);
  await assert.rejects(pending, /cancelled/);
  assert.equal(calls, 1);
});
