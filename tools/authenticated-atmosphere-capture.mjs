import { createHash } from 'node:crypto';

export const FRAME75_ATMOSPHERE_SHA256 = 'e5cad61f1004bc78052405d35316d7f8c435c53460d0775205e79b3d53c49820';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

/** Fixed authenticated diagnostic archive, NOT a general AIRATM decoder.
 * The whole-file pin is checked before reading any archive-controlled offsets.
 * Each caller receives owned resource bytes and newly parsed metadata.
 */
export function readFrame75AtmosphereCapture(bytes) {
  if (!(bytes instanceof Uint8Array)) throw Error('Authenticated frame75 capture required');
  try { Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get.call(bytes.buffer); }
  catch { throw TypeError('Shared capture storage unsupported'); }
  if (bytes.byteLength > 128 * 1024 * 1024
      || sha(bytes) !== FRAME75_ATMOSPHERE_SHA256) throw Error('Authenticated frame75 capture required');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const envelope = JSON.parse(new TextDecoder().decode(bytes.subarray(112, 112 + view.getUint32(104, true))));
  const sections = Object.fromEntries(envelope.sections.map(item => {
    const data = new Uint8Array(bytes.subarray(96 + item.offset, 96 + item.offset + item.length));
    if (sha(data) !== item.sha256) throw Error('Section integrity: ' + item.name);
    return [item.name, data];
  }));
  const offset = 96 + view.getUint32(16, true);
  sections.terrain = new Uint8Array(bytes.subarray(offset));
  if (sha(sections.terrain) !== Buffer.from(bytes.subarray(64, 96)).toString('hex')) throw Error('Terrain section integrity');
  return { captureSHA256: FRAME75_ATMOSPHERE_SHA256, metadata: envelope.metadata, sections };
}
