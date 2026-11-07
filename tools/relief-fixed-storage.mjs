// Compile-only resource experiment. Capacity is NOT logical packet authority.
import { createHash } from 'node:crypto';
import { validateLayouts } from './dawn-capture-compile.mjs';

export const RELIEF_FIXED_WORDS = 16 + 4320 * 2160 + 602 * 602 + 40 + 1025 * 1025;
export const RELIEF_FIXED_BYTES = RELIEF_FIXED_WORDS * 4;
const sourcePin = '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd';
export const RELIEF_FIXED_POLICY = Object.freeze({qaOnly:true, sourceSha256:sourcePin,
  method:'Fixed v3 storage capacity, with independent runtime-array layout control',
  qualityAccepted:false, performanceAccepted:false, ordinaryAccepted:false,
  logicalPacketAuthority:false, portableWgslCertificate:false});
const declaration = '@group(0) @binding(18) var<storage, read> globalRelief: array<f32>;';
const length = 'arrayLength(&globalRelief)';

export function buildFixedReliefStage(input, mode) {
  if (!['original','layout','fixed'].includes(mode)) throw Error('Explicit storage experiment mode required');
  if (createHash('sha256').update(input.code).digest('hex') !== sourcePin) throw Error('Exact current Solar required');
  validateLayouts(input.bindGroups);
  const stage = structuredClone(input);
  const entry = stage.bindGroups[0]?.entries.find(e => e.binding === 18);
  if (!entry?.buffer || entry.buffer.type !== 'read-only-storage'
      || (entry.buffer.minBindingSize ?? 0) !== 0) throw Error('Canonical relief layout required');
  if (stage.code.split(declaration).length !== 2 || !stage.code.includes(length)) throw Error('Canonical relief storage required');
  if (mode !== 'original') entry.buffer.minBindingSize = RELIEF_FIXED_BYTES;
  if (mode === 'fixed') {
    stage.code = stage.code.replace(declaration,
      declaration.replace('array<f32>', `array<f32, ${RELIEF_FIXED_WORDS}>`))
      .replaceAll(length, `${RELIEF_FIXED_WORDS}u`);
  }
  return stage;
}
