import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const [source, destination] = process.argv.slice(2);
assert.ok(isAbsolute(source) && isAbsolute(destination));
const report = JSON.parse(await readFile(join(source, 'report.json'), 'utf8'));
assert.equal(report.passed, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
await mkdir(destination);
const packets = {}, index = [];
let total = 0;
for (const entry of (await readdir(source, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
  assert.ok(entry.isFile() && /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(bin|json|wgsl|png|txt)$/.test(entry.name), 'Unexpected artifact');
  const bytes = await readFile(join(source, entry.name));
  total += bytes.length; assert.ok(total <= 256 * 1024 * 1024, 'Artifact budget exceeded');
  index.push({ file: entry.name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  if (entry.name.endsWith('.bin')) {
    packets[entry.name] = bytes.toString('base64');
    if (entry.name.endsWith('-batched-timestamps.bin')) await writeFile(join(destination, entry.name), bytes, { flag: 'wx' });
  }
  else await writeFile(join(destination, entry.name), bytes, { flag: 'wx' });
}
const archive = gzipSync(Buffer.from(JSON.stringify(packets)));
await writeFile(join(destination, 'packets.json.gz'), archive, { flag: 'wx' });
await writeFile(join(destination, 'packet-index.json'), JSON.stringify({
  format: 'packets.json.gz is a gzip-compressed JSON object mapping original .bin names to base64 bytes; hashes refer to original artifacts',
  totalRawBytes: total, files: index,
  packetArchive: { file: 'packets.json.gz', bytes: archive.length, sha256: createHash('sha256').update(archive).digest('hex') },
}, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ files: index.length, binaryPackets: Object.keys(packets).length, totalRawBytes: total }));
