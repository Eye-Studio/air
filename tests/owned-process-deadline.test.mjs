import test from 'node:test';
import assert from 'node:assert/strict';
import { runOwnedProcess } from '../tools/helpers/owned-process-deadline.mjs';

test('owned deadline preserves ordinary exit and both output streams', async () => {
  const logs = { stdout: '', stderr: '' };
  const result = await runOwnedProcess(process.execPath,
    ['-e', 'process.stdout.write("ok");process.stderr.write("err")'], {
      deadlineMs: 10000, onOutput(stream, data) { logs[stream] += data; },
    });
  assert.equal(result.passed, true);
  assert.equal(result.deadlineExpired, false);
  assert.deepEqual(logs, { stdout: 'ok', stderr: 'err' });
});

test('owned deadline kills only its hanging child and waits for terminal close', async () => {
  const result = await runOwnedProcess(process.execPath,
    ['-e', 'setInterval(()=>{},1000)'], { deadlineMs: 300 });
  assert.equal(result.passed, false);
  assert.equal(result.deadlineExpired, true);
  assert.equal(result.killError, null);
  assert.throws(() => process.kill(result.pid, 0), /ESRCH/);
});

test('nonzero exit is not a deadline; spawn failure and invalid deadlines reject', async () => {
  const result = await runOwnedProcess(process.execPath, ['-e', 'process.exit(7)'], { deadlineMs: 10000 });
  assert.equal(result.code, 7);
  assert.equal(result.passed, false);
  assert.equal(result.deadlineExpired, false);
  await assert.rejects(runOwnedProcess('air-nonexistent-executable-12973', [], { deadlineMs: 1000 }), /ENOENT/);
  assert.throws(() => runOwnedProcess(process.execPath, [], { deadlineMs: 0 }), /deadline/);
});
