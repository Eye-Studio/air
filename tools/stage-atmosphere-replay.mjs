import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeAtmosphereWorkload } from './candidates/atmosphere-workload.mjs';
import { buildAtmosphereWorkloadReplay } from './candidates/atmosphere-workload-replay.mjs';
import { buildAtmosphereWorkloadCounters } from './candidates/atmosphere-workload-counters.mjs';
const [file, destination, mode = 'canonical', variant = 'canonical', ...extra] = process.argv.slice(2);
if (!file || !destination || extra.length || !['canonical', 'counters'].includes(mode)
  || !['canonical', 'sky-directional', 'sky-context'].includes(variant) || mode === 'counters' && variant !== 'canonical')
  throw Error('Expected captured AIRATM01 file, new fixture directory, optional canonical/counters mode and canonical/sky-directional/sky-context variant; counters require canonical');
const stored = await readFile(resolve(file));
if (stored.length > 128 * 1024 * 1024) throw Error('Stored capture budget');
const bytes = file.endsWith('.gz') ? gunzipSync(stored, { maxOutputLength: 128 * 1024 * 1024 }) : stored;
const packet = await decodeAtmosphereWorkload(bytes);
const m = packet.metadata;
if (![m.ownerSession, m.frameSerial, m.viewWidth, m.viewHeight].every(n => Number.isSafeInteger(n) && n > 0)
  || !Number.isSafeInteger(m.resizeGeneration) || m.resizeGeneration < 0
  || !Number.isSafeInteger(m.tileIndex) || m.tileIndex < 0) throw Error('Submitted capture frame identity required');
const canonical = await buildAtmosphereWorkloadReplay(packet, variant);
const replay = mode === 'counters' ? await buildAtmosphereWorkloadCounters(canonical) : canonical;
const sha = b => createHash('sha256').update(b).digest('hex');
const inputs = { uniforms: replay.uniforms, relief: replay.relief, terrain: replay.terrain, directions: replay.directions };
const fixture = { schema: 1, entryPoint: replay.entryPoint, code: replay.code,
  buffers: Object.keys(inputs).map(id => ({ id, path: id + '.bin', kind: id === 'uniforms' ? 'uniform' : 'storage' }))
    .concat({ id: 'output', size: replay.outputBytes, kind: 'storage' }),
  groups: [[{ binding: 0, buffer: 'uniforms' }, { binding: 16, buffer: 'terrain' }, { binding: 18, buffer: 'relief' }], [], [],
    [{ binding: 0, buffer: 'directions' }, { binding: 1, buffer: 'output' }]],
  dispatch: replay.dispatch, output: 'output', outputBytes: replay.outputBytes, completion: replay.completion };
const fixtureBytes = JSON.stringify(fixture), out = resolve(destination); await mkdir(out);
for (const [name, data] of Object.entries(inputs)) await writeFile(join(out, name + '.bin'), data, { flag: 'wx' });
const pixels = new Uint8Array(replay.pixels.buffer);
await writeFile(join(out, 'pixels.bin'), pixels, { flag: 'wx' });
await writeFile(join(out, 'fixture.json'), fixtureBytes, { flag: 'wx' });
const receipt = { schema: 1, scope: replay.scope, mode, variant, counterNames: replay.counterNames ?? null, captureSHA256: sha(bytes), storedSHA256: sha(stored),
  fixtureSHA256: sha(fixtureBytes), codeSHA256: sha(replay.code),
  inputSHA256: Object.fromEntries(Object.entries(inputs).map(([name, data]) => [name, sha(data)])),
  pixelSHA256: sha(pixels), rays: replay.count, sourceFrame: m.frameSerial, tileIndex: m.tileIndex,
  ownerSession: m.ownerSession, resizeGeneration: m.resizeGeneration, uniformVersion: m.uniformVersion,
  reliefVersion: m.reliefVersion, terrainVersion: replay.terrainVersion,
  terrainStorageBytes: replay.terrain.length, captureBuildInfo: m.buildInfo ?? null };
await writeFile(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(receipt));
