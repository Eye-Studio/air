import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

// Own one child directly: no shell, process-name matching or unrelated kills.
export function runOwnedProcess(command, args, { deadlineMs, onOutput = () => {} } = {}) {
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 1) throw TypeError('Positive deadline required');
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let expired = false, spawnError = null, killError = null;
    const timer = setTimeout(() => {
      expired = true;
      try {
        if (!child.kill('SIGKILL')) killError = 'Owned child could not be terminated';
      } catch (error) { killError = String(error); }
    }, deadlineMs);
    child.stdout.on('data', data => onOutput('stdout', data));
    child.stderr.on('data', data => onOutput('stderr', data));
    child.on('error', error => { spawnError = error; });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (spawnError) { reject(spawnError); return; }
      resolve({ pid: child.pid, code, signal, deadlineExpired: expired, killError,
        elapsedMs: performance.now() - start, passed: !expired && code === 0 });
    });
  });
}
