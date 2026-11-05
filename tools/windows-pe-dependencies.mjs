// Static PE metadata inspection only: no filesystem access or binary loading.
const MAX_SECTIONS = 96;
const MAX_IMPORTS = 4096;
const MAX_NAME = 260;
const RVA_LIMIT = 0x100000000;

export function inspectWindowsImports(bytes) {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (!(bytes instanceof Uint8Array)) throw new TypeError('PE bytes must be a Uint8Array or ArrayBuffer');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fail = message => { throw new Error(`Invalid Windows PE: ${message}`); };
  function range(offset, size, label) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 ||
        offset > bytes.length || size > bytes.length - offset) fail(`truncated ${label}`);
  }
  const u16 = offset => view.getUint16(offset, true);
  const u32 = offset => view.getUint32(offset, true);
  range(0, 64, 'DOS header');
  if (u16(0) !== 0x5a4d) fail('missing MZ signature');
  const pe = u32(0x3c);
  if (pe < 64) fail('PE header overlaps DOS header');
  range(pe, 24, 'PE/COFF header');
  if (u32(pe) !== 0x00004550) fail('missing PE signature');
  if (u16(pe + 4) !== 0x8664) fail('machine must be x64');
  const sectionCount = u16(pe + 6);
  if (sectionCount === 0 || sectionCount > MAX_SECTIONS) fail('section count exceeds bounds');
  const optional = pe + 24;
  const optionalSize = u16(pe + 20);
  range(optional, optionalSize, 'optional header');
  if (optionalSize < 112) fail('short PE32+ optional header');
  if (u16(optional) !== 0x20b) fail('expected PE32+');
  const headersSize = u32(optional + 60);
  const directoryCount = u32(optional + 108);
  if (directoryCount > 16 || 112 + directoryCount * 8 > optionalSize) fail('invalid data directory count');
  const sectionTable = optional + optionalSize;
  range(sectionTable, sectionCount * 40, 'section headers');
  if (headersSize < sectionTable + sectionCount * 40) fail('SizeOfHeaders omits section headers');
  range(0, headersSize, 'SizeOfHeaders');

  const sections = [];
  for (let i = 0; i < sectionCount; i++) {
    const offset = sectionTable + i * 40;
    const virtualSize = u32(offset + 8);
    const rva = u32(offset + 12);
    const rawSize = u32(offset + 16);
    const raw = u32(offset + 20);
    const extent = Math.max(virtualSize, rawSize);
    if (rva + extent > RVA_LIMIT) fail('section RVA overflow');
    if (extent && rva < headersSize) fail('section overlaps header RVAs');
    if (rawSize) {
      range(raw, rawSize, 'section raw data');
      if (raw < headersSize) fail('section raw data overlaps headers');
    }
    for (const previous of sections) {
      if (extent && previous.extent && rva < previous.rva + previous.extent && previous.rva < rva + extent)
        fail('overlapping section RVAs');
      if (rawSize && previous.rawSize && raw < previous.raw + previous.rawSize && previous.raw < raw + rawSize)
        fail('overlapping section raw data');
    }
    // Never read virtual zero-fill or raw alignment padding as import metadata.
    sections.push({ rva, raw, rawSize, extent, backed: Math.min(virtualSize || rawSize, rawSize) });
  }

  function mapped(rva, size) {
    if (rva === 0 || rva + size > RVA_LIMIT) fail('invalid RVA');
    if (rva < headersSize) {
      if (size > headersSize - rva) fail('RVA crosses header boundary');
      return { offset: rva, remaining: headersSize - rva };
    }
    for (const section of sections) {
      const delta = rva - section.rva;
      if (delta >= 0 && delta < section.extent) {
        if (delta >= section.backed || size > section.backed - delta) fail('RVA is not raw-backed');
        return { offset: section.raw + delta, remaining: section.backed - delta };
      }
    }
    fail('unmapped RVA');
  }

  function dllName(rva) {
    const { offset, remaining } = mapped(rva, 1);
    let name = '';
    for (let i = 0; i < Math.min(remaining, MAX_NAME + 1); i++) {
      const value = bytes[offset + i];
      if (value === 0) {
        if (!name || name === '.' || name === '..' || /[. ]$/.test(name) ||
            /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) fail('nonportable DLL basename');
        return name;
      }
      if (i === MAX_NAME) fail('DLL name exceeds 260 bytes');
      if (value < 32 || value > 126 || /[\\/:*?"<>|]/.test(String.fromCharCode(value)))
        fail('nonportable DLL basename');
      name += String.fromCharCode(value);
    }
    fail('unterminated DLL name');
  }

  function importsAt(index, descriptorSize, nameOffset, delay = false) {
    if (directoryCount <= index) return [];
    const entry = optional + 112 + index * 8;
    const rva = u32(entry);
    const size = u32(entry + 4);
    if (!rva && !size) return [];
    if (!rva || size < descriptorSize) fail('invalid import directory');
    const { offset } = mapped(rva, size);
    const names = [];
    // One extra descriptor is permitted only for the all-zero terminator.
    for (let i = 0; i <= MAX_IMPORTS; i++) {
      const relative = i * descriptorSize;
      if (relative + descriptorSize > size) fail('unterminated import table');
      const descriptor = offset + relative;
      let nonzero = false;
      for (let word = 0; word < descriptorSize; word += 4) nonzero ||= u32(descriptor + word) !== 0;
      if (!nonzero) return names;
      if (i === MAX_IMPORTS) fail('import count exceeds 4096');
      if (delay && u32(descriptor) !== 1) fail('delay imports require RVA attributes');
      names.push(dllName(u32(descriptor + nameOffset)));
    }
    fail('unterminated import table');
  }

  return { machine: 'x64', imports: importsAt(1, 20, 12), delayImports: importsAt(13, 32, 4, true) };
}
