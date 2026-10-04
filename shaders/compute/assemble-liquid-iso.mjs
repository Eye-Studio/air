import { assembleVolumeLeaves } from './assemble-volume-leaves.mjs';
import { assembleVolumeMask } from './assemble-volume-mask.mjs';

/** Shared shader graph for browser WebGPU and native diagnostics. */
export function assembleLiquidIsoSources(raw) {
  const keys = ['bounds', 'tetra', 'cell', 'initialize', 'reduce', 'reset', 'dispatch', 'control', 'publication'];
  if (!raw || keys.some(key => typeof raw[key] !== 'string' || !raw[key].trim())) {
    throw new TypeError('complete liquid iso shader sources required');
  }
  const leaves = assembleVolumeLeaves(raw.bounds, raw.tetra, raw.cell, { withMask: true });
  return Object.freeze({ ...leaves, mask:assembleVolumeMask(raw.bounds, raw.tetra, raw.cell),
    initialize:raw.initialize, reduce:raw.reduce, reset:raw.reset, dispatch:raw.dispatch,
    control:raw.control, publication:raw.publication });
}
