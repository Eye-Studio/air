import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectWindowsImports } from '../tools/windows-pe-dependencies.mjs';

const PE = 0x80;
const OPT = PE + 24;
const SECTION = OPT + 240;
const RAW = 0x400;
const RVA = 0x1000;
const NORMAL = RAW;
const DELAY = RAW + 0x100;
const NAME = RAW + 0x200;
const DELAY_NAME = RAW + 0x400;
const rva = offset => offset - RAW + RVA;
const dir = index => OPT + 112 + index * 8;

function fixture(rawSize = 0x1000) {
  const bytes = Buffer.alloc(RAW + rawSize);
  bytes.writeUInt16LE(0x5a4d, 0);
  bytes.writeUInt32LE(PE, 0x3c);
  bytes.writeUInt32LE(0x4550, PE);
  bytes.writeUInt16LE(0x8664, PE + 4);
  bytes.writeUInt16LE(1, PE + 6);
  bytes.writeUInt16LE(240, PE + 20);
  bytes.writeUInt16LE(0x20b, OPT);
  bytes.writeUInt32LE(RAW, OPT + 60);
  bytes.writeUInt32LE(16, OPT + 108);
  bytes.write('.rdata', SECTION, 'ascii');
  bytes.writeUInt32LE(rawSize, SECTION + 8);
  bytes.writeUInt32LE(RVA, SECTION + 12);
  bytes.writeUInt32LE(rawSize, SECTION + 16);
  bytes.writeUInt32LE(RAW, SECTION + 20);
  bytes.writeUInt32LE(rva(NORMAL), dir(1));
  bytes.writeUInt32LE(40, dir(1) + 4);
  bytes.writeUInt32LE(RVA + 0x800, NORMAL);
  bytes.writeUInt32LE(rva(NAME), NORMAL + 12);
  bytes.write('KERNEL32.dll\0', NAME, 'ascii');
  bytes.writeUInt32LE(rva(DELAY), dir(13));
  bytes.writeUInt32LE(64, dir(13) + 4);
  bytes.writeUInt32LE(1, DELAY);
  bytes.writeUInt32LE(rva(DELAY_NAME), DELAY + 4);
  bytes.write('USER32.DLL\0', DELAY_NAME, 'ascii');
  return bytes;
}

test('reads synthetic PE32+ x64 normal and delay DLL names without changing bytes', () => {
  const bytes = fixture();
  const before = Buffer.from(bytes);
  assert.deepEqual(inspectWindowsImports(bytes), {
    machine: 'x64', imports: ['KERNEL32.dll'], delayImports: ['USER32.DLL'],
  });
  assert.deepEqual(bytes, before);
  const padded = Buffer.concat([Buffer.alloc(7), bytes, Buffer.alloc(5)]);
  assert.deepEqual(inspectWindowsImports(padded.subarray(7, -5)), inspectWindowsImports(bytes));
  assert.deepEqual(inspectWindowsImports(Uint8Array.from(bytes).buffer), inspectWindowsImports(bytes));
});

test('absent and fully null tables yield empty lists, including header-mapped directories/names', () => {
  const bytes = fixture();
  bytes.fill(0, dir(1), dir(1) + 8);
  bytes.fill(0, dir(13), dir(13) + 8);
  assert.deepEqual(inspectWindowsImports(bytes), { machine: 'x64', imports: [], delayImports: [] });
  bytes.writeUInt32LE(0x300, dir(1));
  bytes.writeUInt32LE(40, dir(1) + 4);
  bytes.writeUInt32LE(0x350, 0x300 + 12);
  bytes.write('header.dll\0', 0x350, 'ascii');
  assert.deepEqual(inspectWindowsImports(bytes).imports, ['header.dll']);
  bytes.fill(0, 0x300, 0x328);
  assert.deepEqual(inspectWindowsImports(bytes).imports, []);
  bytes.writeUInt32LE(rva(DELAY), dir(13));
  bytes.writeUInt32LE(64, dir(13) + 4);
  bytes.fill(0, DELAY, DELAY + 64);
  assert.deepEqual(inspectWindowsImports(bytes).delayImports, []);
});

test('rejects bad signatures, architectures, truncated headers and section data', () => {
  for (const [offset, value, width] of [
    [0, 0, 2], [0x3c, 0xfffffff0, 4], [0x3c, 32, 4], [PE, 0, 4],
    [PE + 4, 0xaa64, 2], [PE + 4, 0x14c, 2], [OPT, 0x10b, 2],
    [PE + 20, 100, 2], [PE + 6, 0, 2], [PE + 6, 97, 2],
    [OPT + 108, 17, 4], [OPT + 60, 0x180, 4], [OPT + 60, 0xffff, 4],
    [SECTION + 16, 0xffff, 4], [SECTION + 20, 0xffffff00, 4],
    [SECTION + 20, 0x100, 4], [SECTION + 12, 0xfffffff0, 4], [SECTION + 12, 0x100, 4],
  ]) {
    const bytes = fixture();
    width === 2 ? bytes.writeUInt16LE(value, offset) : bytes.writeUInt32LE(value, offset);
    assert.throws(() => inspectWindowsImports(bytes), /Invalid Windows PE/);
  }
  for (const end of [0, 63, PE + 23, OPT + 111, SECTION + 39, RAW + 0xfff])
    assert.throws(() => inspectWindowsImports(fixture().subarray(0, end)), /Invalid Windows PE/);
  const shortDirectories = fixture();
  shortDirectories.writeUInt16LE(112, PE + 20);
  assert.throws(() => inspectWindowsImports(shortDirectories), /directory count/);
  assert.throws(() => inspectWindowsImports('path.exe'), TypeError);
});

test('rejects unmapped, virtual-only, crossing, overflowing and inconsistent directory/name RVAs', () => {
  const mutations = [
    b => b.writeUInt32LE(0x900, dir(1)),
    b => b.writeUInt32LE(0, dir(1)),
    b => b.writeUInt32LE(0, dir(1) + 4),
    b => b.writeUInt32LE(19, dir(1) + 4),
    b => b.writeUInt32LE(0xfffffff0, dir(1)),
    b => b.writeUInt32LE(0x3f0, dir(1)),
    b => b.writeUInt32LE(RVA + 0xff0, dir(1)),
    b => b.writeUInt32LE(0x80, SECTION + 8),
    b => { b.writeUInt32LE(0x2000, SECTION + 8); b.writeUInt32LE(RVA + 0x1800, dir(1)); },
    b => b.writeUInt32LE(0, NORMAL + 12),
    b => b.writeUInt32LE(0x900, NORMAL + 12),
    b => b.writeUInt32LE(RVA + 0x1800, NORMAL + 12),
    b => { b.writeUInt32LE(0, dir(13)); },
  ];
  for (const mutate of mutations) {
    const bytes = fixture(); mutate(bytes);
    assert.throws(() => inspectWindowsImports(bytes), /Invalid Windows PE/);
  }
  const zeroVirtual = fixture(); zeroVirtual.writeUInt32LE(0, SECTION + 8);
  assert.deepEqual(inspectWindowsImports(zeroVirtual).imports, ['KERNEL32.dll']);
});

test('rejects overlapping raw or virtual sections', () => {
  for (const overlapRaw of [false, true]) {
    const bytes = fixture();
    bytes.writeUInt16LE(2, PE + 6);
    bytes.writeUInt32LE(0x100, SECTION + 40 + 8);
    bytes.writeUInt32LE(overlapRaw ? 0x3000 : RVA + 0x100, SECTION + 40 + 12);
    bytes.writeUInt32LE(0x100, SECTION + 40 + 16);
    bytes.writeUInt32LE(overlapRaw ? RAW : RAW + 0xe00, SECTION + 40 + 20);
    assert.throws(() => inspectWindowsImports(bytes), /overlapping section/);
  }
});

test('resolves metadata through a second disjoint section, not by treating RVA as file offset', () => {
  const bytes = fixture();
  bytes.writeUInt16LE(2, PE + 6);
  bytes.writeUInt32LE(0x800, SECTION + 8);
  bytes.writeUInt32LE(0x800, SECTION + 16);
  bytes.writeUInt32LE(0x800, SECTION + 40 + 8);
  bytes.writeUInt32LE(0x5000, SECTION + 40 + 12);
  bytes.writeUInt32LE(0x800, SECTION + 40 + 16);
  bytes.writeUInt32LE(RAW + 0x800, SECTION + 40 + 20);
  bytes.writeUInt32LE(0x5000, DELAY + 4);
  bytes.write('second.dll\0', RAW + 0x800, 'ascii');
  assert.deepEqual(inspectWindowsImports(bytes).delayImports, ['second.dll']);
});

test('directory count bounds the available directories without reading undeclared entries', () => {
  const bytes = fixture();
  bytes.writeUInt32LE(2, OPT + 108);
  assert.deepEqual(inspectWindowsImports(bytes), {
    machine: 'x64', imports: ['KERNEL32.dll'], delayImports: [],
  });
  bytes.writeUInt32LE(0, OPT + 108);
  assert.deepEqual(inspectWindowsImports(bytes), { machine: 'x64', imports: [], delayImports: [] });
});

test('requires all descriptor words null at terminator and rejects missing name fields', () => {
  for (const [directory, start, size, nameOffset] of [[1, NORMAL, 20, 12], [13, DELAY, 32, 4]]) {
    for (let word = 0; word < size; word += 4) {
      const bytes = fixture();
      bytes.writeUInt32LE(1, start + size + word);
      bytes.writeUInt32LE(size * 2, dir(directory) + 4);
      assert.throws(() => inspectWindowsImports(bytes), /Invalid Windows PE/);
    }
    const bytes = fixture();
    bytes.writeUInt32LE(size, dir(directory) + 4);
    assert.throws(() => inspectWindowsImports(bytes), /unterminated import table/);
    bytes.writeUInt32LE(size * 2 - 1, dir(directory) + 4);
    assert.throws(() => inspectWindowsImports(bytes), /unterminated import table/);
    bytes.writeUInt32LE(0, start + nameOffset);
    assert.throws(() => inspectWindowsImports(bytes), /invalid RVA/);
  }
});

test('delay attributes must be exactly RVA mode, never VA mode or unknown flags', () => {
  for (const attrs of [0, 2, 3, 0xffffffff]) {
    const bytes = fixture(); bytes.writeUInt32LE(attrs, DELAY);
    assert.throws(() => inspectWindowsImports(bytes), /RVA attributes/);
  }
});

test('DLL basenames reject paths, controls, non-ASCII and nonportable characters', () => {
  for (const name of ['', '.', '..', '../x.dll', 'a/b.dll', 'a\\b.dll', 'C:x.dll',
    'x\x01.dll', 'x\x7f.dll', 'x\x80.dll', 'x\n.dll', 'x?.dll', 'x*.dll', 'x|.dll',
    'x<.dll', 'x>.dll', 'x".dll', 'x.dll ', 'x.dll.', 'CON.dll', 'nul', 'COM1.dll', 'lpt9.DLL']) {
    for (const offset of [NAME, DELAY_NAME]) {
      const bytes = fixture(); bytes.fill(0, offset, offset + 300);
      bytes.write(name + '\0', offset, 'latin1');
      assert.throws(() => inspectWindowsImports(bytes), /DLL basename/);
    }
  }
});

test('name length and terminator must fit both the 260 byte cap and mapped raw extent', () => {
  for (const offset of [NAME, DELAY_NAME]) {
    const bytes = fixture(); bytes.fill(0, offset, offset + 300);
    bytes.write('x'.repeat(260) + '\0', offset, 'ascii');
    const result = inspectWindowsImports(bytes);
    assert.equal((offset === NAME ? result.imports : result.delayImports)[0].length, 260);
    bytes[offset + 260] = 120;
    assert.throws(() => inspectWindowsImports(bytes), /exceeds 260/);
  }
  for (const field of [NORMAL + 12, DELAY + 4]) {
    const bytes = fixture();
    bytes.writeUInt32LE(RVA + 0xffc, field);
    bytes.fill(120, RAW + 0xffc);
    assert.throws(() => inspectWindowsImports(bytes), /unterminated DLL name/);
  }
  const headerName = fixture();
  headerName.writeUInt32LE(RAW - 4, NORMAL + 12);
  headerName.fill(120, RAW - 4, RAW);
  assert.throws(() => inspectWindowsImports(headerName), /unterminated DLL name/);
});

test('each import table accepts 4096 entries plus null terminator, rejects entry 4097', () => {
  for (const [index, size, nameOffset] of [[1, 20, 12], [13, 32, 4]]) {
    const bytes = fixture(0x30000);
    const table = RAW + 0x1000;
    bytes.writeUInt32LE(rva(table), dir(index));
    bytes.writeUInt32LE(4097 * size, dir(index) + 4);
    for (let i = 0; i < 4096; i++) {
      if (index === 13) bytes.writeUInt32LE(1, table + i * size);
      bytes.writeUInt32LE(rva(NAME), table + i * size + nameOffset);
    }
    const result = inspectWindowsImports(bytes);
    assert.equal((index === 1 ? result.imports : result.delayImports).length, 4096);
    bytes.writeUInt32LE(1, table + 4096 * size);
    assert.throws(() => inspectWindowsImports(bytes), /count exceeds 4096/);
  }
});
