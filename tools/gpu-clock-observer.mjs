import { spawn } from 'node:child_process';

const args = Object.freeze([
  '--query-gpu=timestamp,index,name,pstate,clocks.current.graphics,clocks.current.memory,utilization.gpu,power.draw',
  '--format=csv,noheader', '-lms', '100',
]);
const stdoutLimit = 64 * 1024, stderrLimit = 2 * 1024;

/** Passive text capture only; inherits the caller's Job, without verifying it. */
export function startGpuClockObserver({ spawnImpl = spawn, now = () => performance.now() } = {}) {
  const rows = [], errors = [], killAttempts = [];
  let child = null, pending = Buffer.alloc(0), stderr = Buffer.alloc(0), stdoutBytes = 0, stdoutSeen = 0;
  let stderrSeen = 0, finished = false, stopping = false, closeObserved = false, timedOut = false;
  let wallTimer = null, closeTimer = null, stopReason = null, exitCode = null, exitSignal = null;
  let resolve;
  const done = new Promise(r => { resolve = r; });
  const error = value => { if (errors.length < 8) errors.push(String(value).slice(0, 512)); };
  const time = () => {
    try { const v = now(); if (Number.isFinite(v)) return v; } catch (e) { error(e); }
    error('Unavailable monotonic host time'); return null;
  };
  const startedHostMs = time();
  function finish() {
    if (finished) return;
    finished = true; clearTimeout(wallTimer); clearTimeout(closeTimer);
    const incompleteStdoutBytes = pending.length;
    pending = Buffer.alloc(0);
    // On timeout, relinquish only our own pipe/child handles. The inherited Job
    // remains the final ownership backstop if the OS did not terminate the child.
    for (const stream of [child?.stdout, child?.stderr]) {
      try { stream?.destroy(); } catch (e) { error(e); }
    }
    if (!closeObserved) { try { child?.unref?.(); } catch (e) { error(e); } }
    const stoppedHostMs = time();
    const available = rows.length > 0 && errors.length === 0 && !timedOut;
    let stderrText = stderr.toString('utf8');
    while (Buffer.byteLength(stderrText) > stderrLimit) stderrText = stderrText.slice(0, -1);
    resolve(Object.freeze({ available, status: timedOut ? 'timeout' : available ? 'captured' : 'unavailable',
      command: 'nvidia-smi', args: [...args], rows: rows.map(row => Object.freeze({ ...row })),
      stderr: stderrText, stderrTruncated: stderrSeen > stderr.length,
      stdoutBytesRetained: stdoutBytes, stdoutBytesObserved: stdoutSeen, stdoutTruncated: stdoutSeen > stdoutBytes,
      incompleteStdoutBytes, errors: [...errors], killAttempts: [...killAttempts], closeObserved, timedOut,
      exitCode, exitSignal, stopReason: stopReason ?? 'child-close', startedHostMs, stoppedHostMs,
      samplingIntervalMs: 100, wallLimitMs: 20000, closeLimitMs: 2000,
      captureOnly: true, settingsModified: false, countersModified: false, jobInheritanceVerified: false,
      timingMeaning: 'Host receipt time of complete raw lines; no clock parsing or causal attribution',
    }));
  }
  function killOwned(signal) {
    if (!child || closeObserved) return;
    try { killAttempts.push({ signal: signal ?? 'SIGTERM', sent: child.kill(signal) }); }
    catch (e) { error('Owned child kill: ' + e); }
  }
  function stop(reason = 'requested') {
    if (finished || stopping) return done;
    stopping = true; stopReason = reason; clearTimeout(wallTimer);
    closeTimer = setTimeout(() => {
      if (finished) return;
      timedOut = true; error('Owned child close timeout after 2000ms');
      killOwned('SIGKILL'); finish();
    }, 2000);
    closeTimer?.unref?.();
    killOwned();
    return done;
  }
  function onError(e) {
    if (finished) return;
    error(e);
    if (child?.pid) stop('child-error');
    else { stopReason = 'spawn-error'; finish(); }
  }
  try {
    child = spawnImpl('nvidia-smi', [...args], { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    if (!child?.on || !child.stdout?.on || !child.stderr?.on || typeof child.kill !== 'function') throw Error('Owned sampler pipes unavailable');
    child.on('error', onError);
    child.once('close', (code, signal) => {
      if (finished) return;
      closeObserved = true; exitCode = code; exitSignal = signal;
      if (!stopping && code !== 0) error('Sampler exited: ' + code + '/' + signal);
      finish();
    });
    child.stdout.on('error', onError); child.stderr.on('error', onError);
    child.stdout.on('data', chunk => {
      if (finished) return;
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      stdoutSeen += b.length;
      const accepted = b.subarray(0, stdoutLimit - stdoutBytes); stdoutBytes += accepted.length;
      pending = Buffer.concat([pending, accepted]);
      let end;
      while ((end = pending.indexOf(10)) >= 0) {
        const line = pending.subarray(0, end), hostMs = time();
        if (hostMs !== null) rows.push({ hostMs, line: line.toString('utf8').replace(/\r$/, '') });
        pending = pending.subarray(end + 1);
      }
    });
    child.stderr.on('data', chunk => {
      if (finished) return;
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); stderrSeen += b.length;
      stderr = Buffer.concat([stderr, b.subarray(0, stderrLimit - stderr.length)]);
    });
    wallTimer = setTimeout(() => { stop('wall-limit'); }, 20000);
    wallTimer?.unref?.();
  } catch (e) {
    error(e); stopReason = 'spawn-error';
    if (child?.kill) stop('spawn-error'); else finish();
  }
  return { stop: () => stop() };
}
