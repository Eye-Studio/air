import { createHash } from 'node:crypto';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { GLOBAL_RELIEF_CONTRACT as contract } from '../engine/terrain/global-relief-contract.mjs';

/** Package the actual shared field producer's words, never a second sampler. */
export function createGlobalReliefTransfer(sourceBytes, bodyRadius) {
  const field = decodeGlobalRelief(sourceBytes);
  const words = field.gpuPacket(bodyRadius);
  const payload = new Uint8Array(words.length * 4);
  const view = new DataView(payload.buffer);
  for (let i = 0; i < words.length; i++) view.setFloat32(i * 4, words[i], true);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const manifest = Object.freeze({
    schemaVersion: contract.TRANSFER_SCHEMA,
    kind: contract.KIND,
    encoding: contract.ENCODING,
    verticalCrs: contract.VERTICAL_CRS,
    bodyRadius,
    width: field.width,
    height: field.height,
    gpuVersion: contract.VERSION,
    sourceBytes: sourceBytes.byteLength,
    sourceSha256: hash(sourceBytes),
    payloadBytes: payload.byteLength,
    payloadSha256: hash(payload),
  });
  return { manifest, payload };
}
