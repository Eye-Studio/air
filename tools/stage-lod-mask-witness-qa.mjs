import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const [input, output] = process.argv.slice(2);
if (![input, output].every(p => p && path.isAbsolute(p))) throw Error('Existing image fixture and NEW output absolute paths required');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const receipt = JSON.parse(await readFile(new URL('../docs/evidence/selected-lod-fixed-bound-gpu-20261104.json', import.meta.url)));
const fixture = JSON.parse(await readFile(path.join(input, 'fixture.json')));
const canonical = await readFile(path.join(input, 'canonical.bin'));
const shader = await readFile(path.join(input, 'limbWitnessImage.wgsl'));
const world = await readFile(path.join(input, 'limb-control.bin'));
if (sha(canonical) !== receipt.canonicalPacketSha256 || fixture.canonicalPacketSha256 !== receipt.canonicalPacketSha256
  || sha(shader) !== receipt.shaders.limbWitnessImage || world.length !== 112
  || fixture.width !== receipt.width || fixture.height !== receipt.height) throw Error('Captured image source contract differs');
const frame = fixture.frames.find(f => f.name === 'limb-control');
if (!frame || frame.latitude !== 0 || frame.longitude !== -40 || frame.altitude !== 10000000) throw Error('Captured limb view differs');
const captured = receipt.first24L1MaskWitnesses;
if (captured.canonicalT !== -1 || captured.canonicalStatus !== 2 || captured.selectedStatus !== 1 || captured.roi !== false
  || captured.rows.length !== 24) throw Error('Captured mismatch classification differs');
const rows = captured.rows.map(([x, y, t]) => {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= fixture.width || y < 0 || y >= fixture.height
    || !Number.isFinite(t) || t < 0) throw Error('Invalid captured mismatch pixel');
  // The existing kernel's two reference probes are the same selected hit here;
  // neither is relabelled as an independently computed CPU root.
  return [x + y * fixture.width, t, t, 0];
});
await mkdir(output);
const write = (name, bytes) => writeFile(path.join(output, name), bytes, { flag: 'wx' });
await write('canonical.bin', canonical); await write('trace.wgsl', shader); await write('world.bin', world);
await write('witnesses.bin', new Uint8Array(new Float32Array(rows.flat()).buffer));
await write('fixture.json', JSON.stringify({ count: rows.length, rows: captured.rows,
  canonicalSha256: sha(canonical), shaderSha256: sha(shader), worldSha256: sha(world), maxSteps: 192,
  scope: 'Actual captured L1 mask rays, unchanged canonical shader/field; not a CPU oracle, root fix, image rerun or FPS measurement' }));
await copyFile(new URL('../tests/lod-mask-witness-gpu.html', import.meta.url), path.join(output, 'index.html'));
console.log(JSON.stringify({ output, count: rows.length, canonicalSha256: sha(canonical), shaderSha256: sha(shader), worldSha256: sha(world) }));
