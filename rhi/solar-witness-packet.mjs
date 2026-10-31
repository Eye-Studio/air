const MAGIC = 'AIRSOL01';
const MAX_BYTES = 72 * 1024 * 1024;
const encoder = new TextEncoder();
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  value => value.toString(16).padStart(2, '0')).join('');

/** Raw pre-Solar witness, not a complete texture/geometry replay fixture. */
export async function packSolarWitness(capture) {
  const witness = capture?.witness;
  if (!witness) throw TypeError('Solar witness capture required');
  let parts = [];
  for (const name of ['uniform', 'terrain', 'relief']) parts.push([name, witness.resources?.[name]]);
  for (const name of ['baseline', 'candidate']) {
    parts.push([name + '-record', witness.arms?.[name]?.record]);
    if (typeof witness.sources?.[name] !== 'string') throw TypeError('Exact Solar source required');
    parts.push([name + '-wgsl', encoder.encode(witness.sources[name])]);
  }
  let length = 0;
  for (const [name, bytes] of parts) {
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength) throw TypeError('Missing witness bytes: ' + name);
    length += bytes.byteLength;
  }
  if (length > MAX_BYTES || parts[0][1].byteLength !== 496
    || parts.find(([name]) => name === 'baseline-record')[1].byteLength !== 384
    || parts.find(([name]) => name === 'candidate-record')[1].byteLength !== 384) throw RangeError('Solar witness byte budget/ABI');
  const arms = Object.fromEntries(['baseline', 'candidate'].map(name => {
    const {record, ...metadata} = witness.arms[name]; return [name, metadata];
  }));
  const metadataJSON=JSON.stringify({version:1,scope:'pre-Solar compact pixel and bound height buffers; not full Solar resources',
    metadata:capture.metadata,width:capture.width,height:capture.height,analysis:capture.analysis,pixel:{x:witness.x,y:witness.y},arms});
  if(encoder.encode(metadataJSON).byteLength>256*1024)throw RangeError('Solar witness header budget');
  const detachedMetadata=JSON.parse(metadataJSON);
  // Own bytes and metadata before the first asynchronous digest.
  parts=parts.map(([name,bytes])=>[name,bytes.slice()]);
  let offset = 0;
  const sections = [];
  for (const [name, bytes] of parts) {
    sections.push({ name, offset, length: bytes.byteLength, sha256: await hash(bytes) });
    offset += bytes.byteLength;
  }
  const header = encoder.encode(JSON.stringify({...detachedMetadata,sections}));
  if (header.byteLength > 256 * 1024) throw RangeError('Solar witness header budget');
  const packet = new Uint8Array(12 + header.byteLength + length);
  packet.set(encoder.encode(MAGIC));new DataView(packet.buffer).setUint32(8, header.byteLength, true);
  packet.set(header, 12);offset = 12 + header.byteLength;
  for (const [, bytes] of parts) {packet.set(bytes, offset);offset += bytes.byteLength;}
  return packet;
}

export async function unpackSolarWitness(packet) {
  if (!(packet instanceof Uint8Array) || packet.byteLength < 12 || packet.byteLength > MAX_BYTES + 256 * 1024 + 12
    || new TextDecoder().decode(packet.subarray(0, 8)) !== MAGIC) throw TypeError('Invalid AIRSOL01 packet');
  packet=packet.slice();
  const headerSize = new DataView(packet.buffer, packet.byteOffset, packet.byteLength).getUint32(8, true);
  if (headerSize > 256 * 1024 || 12 + headerSize > packet.byteLength) throw RangeError('Invalid Solar witness header');
  const header = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(packet.subarray(12, 12 + headerSize)));
  if (header.version !== 1 || !Array.isArray(header.sections) || header.sections.length !== 7) throw TypeError('Invalid Solar witness schema');
  const names = ['uniform','terrain','relief','baseline-record','baseline-wgsl','candidate-record','candidate-wgsl'];
  const sections = Object.create(null);let offset = 0;
  for (let i = 0; i < names.length; i++) {
    const entry = header.sections[i];
    if (entry.name !== names[i] || entry.offset !== offset || !Number.isSafeInteger(entry.length) || entry.length < 1
      || 12 + headerSize + offset + entry.length > packet.byteLength) throw RangeError('Invalid Solar witness section');
    const bytes = packet.slice(12 + headerSize + offset, 12 + headerSize + offset + entry.length);
    if (await hash(bytes) !== entry.sha256) throw Error('Solar witness checksum: ' + entry.name);
    sections[entry.name] = bytes;offset += entry.length;
  }
  if (12 + headerSize + offset !== packet.byteLength || sections.uniform.byteLength !== 496
    || sections['baseline-record'].byteLength !== 384 || sections['candidate-record'].byteLength !== 384) throw RangeError('Solar witness trailing bytes/ABI');
  return {header, sections};
}
