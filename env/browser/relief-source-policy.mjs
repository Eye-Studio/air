import { selectReliefSourceCapability } from '../../engine/terrain/relief-source-capability.mjs';

const FULL = Object.freeze({ capability: 'full', mode: 'legacy' });
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/** Explicit loopback QA policy ONLY: the point-pair public-default cost gate
 * failed. Caller must retain mode and atomically publish owned packet/source
 * cohorts. Adaptive changes schema selection, not shader math or quality.
 */
export function chooseReliefSourcePolicy({ precisionQA, globalRelief, packet, location } = {}) {
  if (typeof precisionQA !== 'boolean' || typeof globalRelief !== 'boolean'
      || !location || typeof location !== 'object' || typeof location.hostname !== 'string'
      || !location.hostname || /[\s/?#]/.test(location.hostname)
      || typeof location.search !== 'string' || location.search !== '' && !location.search.startsWith('?')) {
    throw TypeError('Boolean relief policy flags and valid location required');
  }
  let parsed;
  try { parsed = new URL('https://' + location.hostname + '/'); }
  catch { throw TypeError('Valid location hostname required'); }
  if (parsed.username || parsed.password || parsed.port || parsed.pathname !== '/'
      || parsed.hostname.toLowerCase() !== location.hostname.toLowerCase()) throw TypeError('Valid location hostname required');
  const params = new URLSearchParams(location.search);
  if (!globalRelief) return FULL;
  const parentOrbitQA=params.get('reliefParentFine')==='1'
    && ['orbit-inside','orbit-near','orbit-far'].includes(params.get('qa'));
  if ((!precisionQA || params.get('qa') === 'planet-shadows' || parentOrbitQA)
      && params.get('framePerf') === '1' && LOOPBACK.includes(location.hostname)
      && params.get('reliefSourceCohorts') === '1') {
    const value = params.get('reliefPointPair');
    const mode = params.get('reliefParentFine') === '1' ? 'parent-fine'
      : value === '1' ? 'point-pair' : value === 'adaptive' ? 'adaptive' : 'legacy';
    if(mode==='parent-fine'&&(value==='1'||value==='adaptive'))throw TypeError('Conflicting relief QA policies');
    const options = { pointPair: mode === 'point-pair', adaptive: mode === 'adaptive', parentFine: mode === 'parent-fine' };
    return Object.freeze({ capability: packet ? selectReliefSourceCapability(packet, options) : 'overview-v1', mode });
  }
  return FULL;
}
