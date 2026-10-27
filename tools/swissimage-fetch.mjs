function pause(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, milliseconds);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}

/** At most30starts/minute, below the provider's40/minute general REST fair-use limit. */
export function createSwissimageFetch({
  fetchPort = globalThis.fetch,
  now = Date.now,
  wait = pause,
} = {}) {
  if (typeof fetchPort !== 'function' || typeof now !== 'function' || typeof wait !== 'function')
    throw TypeError('Swiss fetch ports');
  let nextStart = -Infinity,
    tail = Promise.resolve();
  return (url, options = {}) => {
    const pending = tail.then(async () => {
      options.signal?.throwIfAborted();
      const delay = Math.max(0, nextStart - now());
      if (delay) await wait(delay, options.signal);
      options.signal?.throwIfAborted();
      nextStart = now() + 2000;
      return fetchPort(url, options);
    });
    tail = pending.catch(() => {});
    return pending;
  };
}
