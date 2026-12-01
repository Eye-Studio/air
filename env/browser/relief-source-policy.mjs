import { selectReliefSourceCapability } from '../../engine/terrain/relief-source-capability.mjs';

const FULL = Object.freeze({ capability: 'full', mode: 'legacy' });
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/** The caller admits ordinary adaptive use separately from local QA overrides.
 * Missing startup data stays full unless the host explicitly promises a deferred overview.
 * The RHI owns atomic packet/source publication after schema selection.
 */
export function chooseReliefSourcePolicy({ precisionQA, globalRelief, packet, location, ordinaryAdaptive = false,
  deferredOverview = false } = {}) {
  if (typeof precisionQA !== 'boolean' || typeof globalRelief !== 'boolean'
      || typeof ordinaryAdaptive !== 'boolean' || typeof deferredOverview !== 'boolean'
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
  if ((!precisionQA || params.get('qa') === 'planet-shadows')
      && params.get('framePerf') === '1' && LOOPBACK.includes(location.hostname)
      && params.get('reliefSourceCohorts') === '1') {
    const value = params.get('reliefPointPair');
    const mode = value === '1' ? 'point-pair' : value === 'adaptive' ? 'adaptive' : 'legacy';
    const options = { pointPair: mode === 'point-pair', adaptive: mode === 'adaptive' };
    return Object.freeze({ capability: packet ? selectReliefSourceCapability(packet, options) : 'overview-v1', mode });
  }
  if (!precisionQA && ordinaryAdaptive && !params.getAll('reliefSourceCohorts').includes('0')) {
    if (!packet) return deferredOverview ? Object.freeze({ capability: 'regional-v1', mode: 'adaptive' }) : FULL;
    const selected = selectReliefSourceCapability(packet, { adaptive: true });
    // One v1 source accepts both coarse startup and later primary fine data.
    const capability = selected === 'overview-v1' ? 'regional-v1' : selected;
    if (capability === 'regional-v1' || capability === 'single-point-v3' || capability === 'point-pair-v3-v4') {
      return Object.freeze({ capability, mode: 'adaptive' });
    }
  }
  return FULL;
}
