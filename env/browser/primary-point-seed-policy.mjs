// Experimental acceleration must not silently change public/default rendering.
export function primaryPointSeedRequested({ hostname, search, scene, rocketMission = false, globalRelief = false }) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)
      || scene !== 'earth' || rocketMission || !globalRelief) return false;
  const params = new URLSearchParams(search);
  return ['planetPrimary', 'planetPointSeed', 'framePerf'].every(key =>
    params.getAll(key).length === 1 && params.get(key) === '1');
}
