import test from 'node:test';
import assert from 'node:assert/strict';
import { replaceFile } from '../tools/replace-file.mjs';

test('transient Windows replacement denial retries without deleting the destination', async () => {
  const waits = []; let calls = 0;
  await replaceFile('complete.tmp', 'existing.json', { platform: 'win32',
    replace: async (source, destination) => {
      assert.equal(source, 'complete.tmp'); assert.equal(destination, 'existing.json');
      if (++calls < 4) throw Object.assign(Error('sharing violation'), { code: 'EPERM' });
    }, wait: async ms => { waits.push(ms); } });
  assert.equal(calls, 4); assert.deepEqual(waits, [10, 20, 40]);
});

test('persistent denial is bounded and unrelated or non-Windows errors fail immediately', async () => {
  let calls = 0, duration = 0;
  const error = Object.assign(Error('denied'), { code: 'EACCES' });
  await assert.rejects(replaceFile('a', 'b', { platform: 'win32',
    replace: async () => { calls++; throw error; }, wait: async ms => { duration += ms; } }), error);
  assert.equal(calls, 9); assert.equal(duration, 470);
  for (const [platform, code] of [['linux', 'EPERM'], ['win32', 'ENOENT']]) {
    calls = 0;
    await assert.rejects(replaceFile('a', 'b', { platform,
      replace: async () => { calls++; throw Object.assign(Error('IO'), { code }); },
      wait: () => assert.fail('unexpected retry') }));
    assert.equal(calls, 1);
  }
});
