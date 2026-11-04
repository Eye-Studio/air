const magic = new TextEncoder().encode('AIRSPC01');
const MAX_BYTES = 1024 * 1024 * 1024;

export function specularCaptureBlob(capture) {
  if (capture?.schemaVersion !== 1 || capture.kind !== 'single-frame-specular-capture') throw Error('Specular capture required');
  const { inputs, output, ...metadata } = capture;
  const chunks = []; let offset = 0;
  const entries = list => {
    if (!Array.isArray(list) || !list.length) throw Error('Capture resource list required');
    return list.map(({ id, descriptor, parts }) => ({ id, descriptor,
      parts: parts.map(({ bytes, ...part }) => {
        if (!(bytes instanceof Uint8Array) || !bytes.length) throw Error('Capture byte part required');
        const entry = { ...part, offset, byteLength: bytes.length };
        offset += bytes.length;
        if (!Number.isSafeInteger(offset) || offset > MAX_BYTES) throw Error('Capture file budget exceeded');
        chunks.push(bytes); return entry;
      }) }));
  };
  const index = new TextEncoder().encode(JSON.stringify({ ...metadata, inputs: entries(inputs), output: entries(output) }));
  if (index.length > 16 * 1024 * 1024) throw Error('Capture metadata budget exceeded');
  const header = new Uint8Array(16); header.set(magic);
  const words = new DataView(header.buffer); words.setUint32(8, index.length, true); words.setUint32(12, offset, true);
  return new Blob([header, index, ...chunks], { type: 'application/octet-stream' });
}

export function decodeSpecularCapture(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16 || magic.some((v,i) => bytes[i] !== v)) throw Error('Invalid AIRSPC01 header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const indexLength = view.getUint32(8,true), payloadLength = view.getUint32(12,true);
  if (indexLength > 16 * 1024 * 1024 || payloadLength > MAX_BYTES || bytes.length !== 16 + indexLength + payloadLength) throw Error('Invalid capture file extent');
  const capture = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(16,16+indexLength)));
  if (capture.schemaVersion !== 1 || capture.kind !== 'single-frame-specular-capture') throw Error('Invalid capture schema');
  let offset = 0;
  for (const list of [capture.inputs, capture.output]) {
    if (!Array.isArray(list) || !list.length) throw Error('Missing capture resource list');
    for (const resource of list) {
      if (!Array.isArray(resource.parts) || !resource.parts.length) throw Error('Missing capture resource parts');
      for (const part of resource.parts) {
        if (part.offset !== offset || !Number.isSafeInteger(part.byteLength) || part.byteLength < 1
          || offset + part.byteLength > payloadLength) throw Error('Invalid capture part range');
        part.bytes = bytes.slice(16 + indexLength + offset, 16 + indexLength + offset + part.byteLength);
        offset += part.byteLength;
      }
    }
  }
  if (offset !== payloadLength) throw Error('Unreferenced capture payload');
  return capture;
}
