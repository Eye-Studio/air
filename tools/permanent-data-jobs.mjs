/** Domain-independent bounded permanent-data cook scheduler. No network or geodata. */

function assertKey(key) {
  if (typeof key !== 'string') throw TypeError('Permanent data job key');
  if (key.length < 1 || key.length > 160) throw RangeError('Permanent data job key');
  return key;
}

/**
 * Isolated cook queue: inject readPrepared/prepare/admission.
 * One running preparation, warm reuse without claim, completed/failed eviction only.
 */
export function createPermanentDataJobs({
  readPrepared,
  prepare,
  admission,
  maxJobs = 16,
  deadlineMs = 210000,
  refreshFailed,
} = {}) {
  if (typeof readPrepared !== 'function' || typeof prepare !== 'function') {
    throw TypeError('Permanent data job ports');
  }
  if (!admission || typeof admission.claim !== 'function') {
    throw TypeError('Permanent data admission port');
  }
  if (refreshFailed !== undefined && typeof refreshFailed !== 'function') {
    throw TypeError('Permanent data failed-refresh port');
  }
  if (!Number.isInteger(maxJobs) || maxJobs < 1 || maxJobs > 64
    || !Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 240000) {
    throw RangeError('Permanent data job budget');
  }

  const jobs = new Map();
  const lifetime = new AbortController();
  let running = false;
  let disposed = false;

  function snapshot(job) {
    return {
      status: job.status,
      key: job.key,
      ...(job.entry ? { entry: job.entry } : {}),
      ...(job.error ? { error: job.error } : {}),
    };
  }

  function disposedError() {
    const reason = lifetime.signal.reason;
    return reason instanceof Error ? reason : Error('Permanent data jobs disposed');
  }

  function failJob(job, error) {
    job.status = 'failed';
    job.error = error instanceof Error ? error.message : String(error);
    job.entry = undefined;
  }

  function stopPending(error) {
    for (const job of jobs.values()) {
      if (job.status === 'checking' || job.status === 'queued' || job.status === 'preparing') {
        failJob(job, error);
      }
    }
  }

  async function pump() {
    if (running || disposed) return;
    running = true;
    try {
      for (const job of jobs.values()) {
        if (disposed) break;
        if (job.status !== 'queued') continue;
        job.status = 'preparing';
        const deadline = new AbortController();
        const timer = setTimeout(
          () => deadline.abort(Error('Permanent data preparation deadline')),
          deadlineMs,
        );
        const signal = AbortSignal.any([lifetime.signal, deadline.signal]);
        try {
          const allowed = await admission.claim(job.key);
          signal.throwIfAborted();
          if (disposed) throw disposedError();
          if (!allowed?.allowed) {
            throw Error(`Permanent data preparation admission: ${allowed?.reason ?? 'refused'}`);
          }
          await prepare(job.key, signal);
          signal.throwIfAborted();
          if (disposed) throw disposedError();
          job.entry = await readPrepared(job.key);
          signal.throwIfAborted();
          if (disposed) throw disposedError();
          if (!job.entry) throw Error('Permanent data preparation produced no verified asset');
          job.status = 'ready';
          job.error = undefined;
        } catch (error) {
          if (disposed) failJob(job, disposedError());
          else failJob(job, error);
        } finally {
          clearTimeout(timer);
        }
      }
    } finally {
      running = false;
    }
  }

  function admit() {
    if (jobs.size < maxJobs) return true;
    for (const [key, job] of jobs) {
      if (job.status === 'ready' || job.status === 'failed') {
        jobs.delete(key);
        return true;
      }
    }
    return false;
  }

  return {
    request(key) {
      if (disposed) return Promise.reject(disposedError());
      key = assertKey(key);
      const previous = jobs.get(key);
      if (previous) return previous.check.then(async () => {
        if (previous.status === 'failed' && refreshFailed) {
          // Read-only reconciliation: never requeue a failed cook or claim admission.
          previous.refresh ??= (async () => {
            try {
              const entry = await refreshFailed(key);
              if (disposed) throw disposedError();
              if (entry) {
                previous.entry = entry;
                previous.status = 'ready';
                previous.error = undefined;
              }
            } catch (error) { failJob(previous, disposed ? disposedError() : error); }
          })().finally(() => { previous.refresh = null; });
          await previous.refresh;
        }
        if (disposed) throw disposedError();
        return snapshot(previous);
      });
      if (!admit()) return Promise.resolve({ status: 'busy', key });
      const job = { key, status: 'checking' };
      jobs.set(key, job);
      job.check = (async () => {
        try {
          job.entry = await readPrepared(key);
          if (disposed) throw disposedError();
          if (job.entry) {
            job.status = 'ready';
            job.error = undefined;
          } else {
            job.status = 'queued';
          }
        } catch (error) {
          if (disposed) failJob(job, disposedError());
          else failJob(job, error);
        }
      })();
      return job.check.then(() => {
        void pump();
        return snapshot(job);
      });
    },

    async asset(key) {
      if (disposed) throw disposedError();
      key = assertKey(key);
      const entry = await readPrepared(key);
      if (disposed) throw disposedError();
      return entry;
    },

    stats: () => ({
      jobs: jobs.size,
      running,
      disposed,
      states: [...jobs.values()].map(snapshot),
    }),

    dispose() {
      if (disposed) return;
      disposed = true;
      const error = Error('Permanent data jobs disposed');
      lifetime.abort(error);
      stopPending(error);
    },
  };
}

/** One preparation/concurrency budget across independent geographic domains. */
export function createSharedPermanentDataJobs(options = {}) {
  const domains = new Map();
  const route = key => {
    const split = key.indexOf('/');
    const ports = domains.get(key.slice(0, split));
    if (!ports) throw RangeError('Unknown permanent data domain');
    return { ports, key: key.slice(split + 1) };
  };
  const queue = createPermanentDataJobs({ ...options,
    readPrepared: key => { const item = route(key); return item.ports.readPrepared(item.key); },
    prepare: (key, signal) => { const item = route(key); return item.ports.prepare(item.key, signal); },
    refreshFailed: key => { const item = route(key); return item.ports.refreshFailed?.(item.key); },
    admission: { claim: key => { const item = route(key); return item.ports.admission.claim(item.key); } },
  });
  return {
    register(name, ports) {
      if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,23}$/.test(name) || domains.size >= 16
        || domains.has(name) || typeof ports?.readPrepared !== 'function' || typeof ports.prepare !== 'function'
        || typeof ports.admission?.claim !== 'function'
        || (ports.refreshFailed !== undefined && typeof ports.refreshFailed !== 'function')) throw TypeError('Permanent data domain ports');
      domains.set(name, ports);
      const scopedKey = key => assertKey(`${name}/${assertKey(key)}`);
      // Provider identity belongs to the queue, not the geographic tile schema.
      // Two providers may legitimately serve the same public imagery address.
      return Object.freeze({
        request(key) {
          return queue.request(scopedKey(key)).then(state => ({ ...state, key }));
        },
        asset(key) { return queue.asset(scopedKey(key)); },
        stats: queue.stats, dispose: queue.dispose,
      });
    },
    stats: queue.stats, dispose: queue.dispose,
  };
}
