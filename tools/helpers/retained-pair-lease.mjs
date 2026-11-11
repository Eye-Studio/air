/** QA only: two official exclusive sessions, one caller-owned immutable pipeline cache.
 * The GPU port must lend the same physical device; this adapter never creates a port
 * or destroys a device itself. Official release/discard/fence behavior is unchanged.
 * Each owner gets one attempt, even on failure; create a new host for a new probe.
 */
export function createRetainedPairLeaseHost({ factory, cache } = {}) {
  if (typeof factory?.create !== 'function') throw TypeError('Official session factory required');
  if (!cache || ['getCompute', 'snapshot', 'retire'].some(key => typeof cache[key] !== 'function')) {
    throw TypeError('Shared immutable pipeline cache required');
  }
  const names = ['reference', 'candidate'];
  const owners = Object.fromEntries(names.map(name => [name, {
    session: factory.create({ cache }), device: null, deviceId: null,
    attempted: false, acquired: false, cacheShared: false,
    releasing: false, released: false, error: null,
  }]));
  if (owners.reference.session === owners.candidate.session) {
    throw Error('Two independent official factory instances required');
  }
  let selected = null, pending = null, acquireCalls = 0, acquisitions = 0, releases = 0;
  const devices = new Map(), events = [];
  const log = (type, owner, extra = {}) => events.push({ sequence: events.length + 1, type, owner, ...extra });
  const detached = value => JSON.parse(JSON.stringify(value));

  function select(owner) {
    if (!names.includes(owner)) throw TypeError('Owner must be reference or candidate');
    if (pending) throw Error('Cannot select during pending acquire');
    if (selected !== null) throw Error('Owner selection must be consumed by acquire');
    if (owners[owner].attempted) throw Error(`Owner ${owner} already attempted acquisition`);
    selected = owner;
    log('select', owner);
  }

  async function acquire(options) {
    if (pending) throw Error('Acquire already pending');
    if (selected === null) throw Error('Select an owner before each acquire');
    const name = selected, owner = owners[name];
    selected = null;
    pending = name;
    owner.attempted = true;
    acquireCalls++;
    log('acquire-start', name);
    try {
      const lease = await owner.session.acquire(options);
      owner.device = lease.device;
      if (!devices.has(lease.device)) devices.set(lease.device, devices.size + 1);
      owner.deviceId = devices.get(lease.device);
      owner.acquired = true;
      owner.cacheShared = lease.pipelineCache === cache;
      acquisitions++;
      log('acquired', name, { deviceId: owner.deviceId, cacheShared: owner.cacheShared });
      let releasePromise;
      function release(...args) {
        if (releasePromise) return releasePromise;
        owner.releasing = true;
        log('release-start', name);
        // Invoke the actual lease exactly once, including its queue fence and discard policy.
        let result;
        try { result = lease.release(...args); }
        catch (error) { result = Promise.reject(error); }
        releasePromise = Promise.resolve(result).then(value => {
          owner.releasing = false;
          owner.released = true;
          releases++;
          log('released', name);
          return value;
        }, error => {
          owner.releasing = false;
          owner.error = String(error);
          log('release-failed', name, { error: owner.error });
          throw error;
        });
        return releasePromise;
      }
      if (!owner.device || !owner.cacheShared) {
        await release();
        throw Error('Official lease must expose an actual device and the passed shared pipeline cache');
      }
      // Frozen official leases cannot be patched. Preserve all own descriptors,
      // including non-enumerable/symbol fields, and bind methods to the real lease.
      const descriptors = Object.getOwnPropertyDescriptors(lease);
      for (const key of Reflect.ownKeys(descriptors)) {
        const descriptor = descriptors[key];
        if (typeof descriptor.value === 'function') descriptor.value = descriptor.value.bind(lease);
      }
      descriptors.release.value = release;
      return Object.freeze(Object.create(Object.getPrototypeOf(lease), descriptors));
    } catch (error) {
      owner.error = String(error);
      log('acquire-failed', name, { error: owner.error });
      throw error;
    } finally {
      pending = null;
    }
  }

  function snapshot() {
    const both = names.every(name => owners[name].acquired);
    return detached({ selected, pending, acquireCalls, acquisitions, releases,
      physicalSameDevice: both ? owners.reference.device === owners.candidate.device : null,
      sharedPipelineCache: both ? names.every(name => owners[name].cacheShared) : null,
      owners: Object.fromEntries(names.map(name => {
        const { session, device, ...receipt } = owners[name];
        return [name, { ...receipt, factorySnapshot: session.snapshot() }];
      })), events });
  }

  function assertSharedDevice() {
    if (acquireCalls !== 2 || acquisitions !== 2
      || !names.every(name => owners[name].acquired && owners[name].cacheShared && !owners[name].error)
      || owners.reference.device !== owners.candidate.device) {
      throw Error('Retained pair requires exactly two acquired owners on the same actual device and shared cache');
    }
    return snapshot();
  }
  return Object.freeze({ select, acquire, snapshot, assertSharedDevice });
}
