/** Immutable per-submission packet. A true history flag requires the owner to
 * have committed the previous presented view, optics and transport generation. */
export function packOpticalTemporalSettings({ width, height, maxHistory = 64, historyValid = false,
  depthAbsolute = .01, depthRelative = .002, normalCosine = .95, cocTolerance = .5 } = {}) {
  for (const size of [width, height]) if (!Number.isInteger(size) || size < 1 || size > 16384) throw RangeError('Temporal extent');
  if (!Number.isInteger(maxHistory) || maxHistory < 2 || maxHistory > 64) throw RangeError('Temporal sample cap');
  if (typeof historyValid !== 'boolean') throw TypeError('Explicit temporal history policy');
  for (const value of [depthAbsolute, depthRelative, normalCosine, cocTolerance])
    if (!Number.isFinite(value)) throw RangeError('Finite temporal tolerance required');
  if (depthAbsolute <= 0 || depthAbsolute > .1 || depthRelative < 0 || depthRelative > .01
    || normalCosine < .9 || normalCosine > 1 || cocTolerance < 0 || cocTolerance > 1)
    throw RangeError('Temporal rejection tolerance');
  const packet = new ArrayBuffer(32);
  new Uint32Array(packet).set([width, height, maxHistory, +historyValid]);
  const values = new Float32Array(packet); values.set([depthAbsolute, depthRelative, normalCosine, cocTolerance], 4);
  return new Uint8Array(packet);
}
