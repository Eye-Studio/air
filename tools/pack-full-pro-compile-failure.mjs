import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync, readdirSync, readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gzipSync, gunzipSync} from 'node:zlib';

const MAX_FILE = 16 * 1024 * 1024, MAX_TOTAL = 64 * 1024 * 1024, MAX_COUNT = 128;
const HOST = 'source-tools__reconstructed-indirect-host-motion-gpu.mjs';
const ORIGINAL_HOST_SHA = '80f4498604898bde475519d88f9cc55d6302a3ce5842a43f0cea595d18d51205';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const stages = {directPrepare:76556, atmosphere:25032, directLighting:54123, directSolarVisibility:36643};
const sources = ['engine__render__reflection-demand.js', 'env__browser__modules.mjs',
  'rhi__glass-transport-plan.js', 'rhi__indirect-technique-demand.mjs', 'rhi__webgpu-frame-targets.js',
  'rhi__webgpu-glass-transport.js', 'rhi__webgpu-pro-pipelines.js', 'rhi__webgpu-reconstructed-indirect.mjs',
  'rhi__webgpu.js', 'tools__helpers__indirect-motion-fixtures.mjs', 'tools__reconstructed-indirect-host-motion-gpu.mjs'];
const expected = new Set(['adapter.json', 'fixture.json', 'material.bin', 'progress.json', 'failed-validation.json', 'stdout.log',
  ...sources.map(n => 'source-' + n), ...[0,1,2,3,8].map(n => `input-${n}.bin`),
  ...[1,6,7,12,16,17,18].map(n => `scene-${n}.bin`),
  ...Array.from({length:16}, (_, i) => `compile-${String(i).padStart(3,'0')}`).flatMap(n => [n+'.wgsl', n+'-request.json', n+'-diagnostics.json'])]);
function safe(name) {
  assert.equal(typeof name, 'string');
  assert.match(name, /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,159}$/);
  assert.ok(!name.includes('..'), 'Unsafe filename');
}
function bounded(files) {
  assert.ok(files instanceof Map && files.size > 0 && files.size <= MAX_COUNT);
  let total = 0;
  for (const [name, bytes] of files) {
    safe(name); assert.ok(Buffer.isBuffer(bytes) && bytes.length <= MAX_FILE);
    total += bytes.length; assert.ok(total <= MAX_TOTAL, 'Archive exceeds total limit');
  }
}
/** Offline semantic checks only; never executes archived source or shaders. */
export function verifyFullProCompileFailure(files) {
  bounded(files);
  assert.deepEqual([...files.keys()].sort(), [...expected].sort(), 'Compile failure must contain no frame/report/timestamp artifacts');
  const text = name => files.get(name).toString('utf8');
  const json = name => JSON.parse(text(name));
  assert.deepEqual(json('failed-validation.json'), {message:null, errors:['Pro motion device deadline']});
  const progress = json('progress.json');
  assert.equal(progress.phase, 'compile'); assert.equal(progress.id, 'compile-015');
  assert.equal(progress.stage, json('compile-015-request.json').stage);
  assert.equal(sha(files.get(HOST)), ORIGINAL_HOST_SHA, 'Executed original source blob, never current probe');
  const host = text(HOST);
  assert.match(host, /const selected=fullPro\?pro:\{/);
  assert.match(host, /if\(fullPro\)assert\.deepEqual\(Array\.from\(plan\.passes\),\['trace','direct','specular','glossyCopy','indirect','atmosphere','output'\]\)/);
  assert.match(host, /fullPro\?240000:100000/);
  assert.match(host, /await pro\.requestCoreCompilation\(\)/);
  for (let i=0; i<16; i++) {
    const id = `compile-${String(i).padStart(3,'0')}`, request = json(id+'-request.json');
    assert.match(request.entryPoint, /^[A-Za-z_][A-Za-z0-9_]*$/);
    assert.ok(Array.isArray(request.bindGroups) && request.bindGroups.length >= 2);
    assert.ok(text(id+'.wgsl').includes('fn '+request.entryPoint+'('), 'Requested entry must exist');
    const diagnostics = json(id+'-diagnostics.json');
    assert.ok(Array.isArray(diagnostics)); assert.deepEqual(diagnostics.filter(m => m.type === 'error'), []);
  }
  assert.equal(json('compile-003-request.json').entryPoint, 'directMain');
  assert.match(text('compile-003.wgsl'), /if \(hit\.t < 0\.0\) \{ color = getPrimarySkyColorFromProMiss\(rd\); \}/);
  const log = text('stdout.log');
  for (const [name, ms] of Object.entries(stages)) {
    const matches = [...log.matchAll(new RegExp(`\\[WebGPU\\] ready ${name} \\((\\d+) ms\\)`, 'g'))];
    assert.equal(matches.length, 1, name); assert.equal(Number(matches[0][1]), ms, name+' compiler-log elapsed ms');
  }
  assert.match(log, /AssertionError \[ERR_ASSERTION\]/); assert.match(log, /assert\.ok\(captured\)/);
  assert.match(log, /actual: null/);
  return {failedDeadline:true, frameDispatched:false, compilerLogElapsedMs:{...stages},
    scope:'Failed compilation only; log elapsed durations are not accepted GPU dispatch timings. No FPS, speedup, stability or quality acceptance.'};
}

export function readFullProCompileFailureSource(folder, logPath) {
  const files = new Map();
  const names = readdirSync(folder); assert.ok(names.length < MAX_COUNT);
  const read = path => {
    const stat = lstatSync(path); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= MAX_FILE);
    return readFileSync(path);
  };
  for (const name of names) { safe(name); files.set(name, read(join(folder,name))); }
  assert.ok(!files.has('stdout.log')); files.set('stdout.log', read(logPath));
  verifyFullProCompileFailure(files); return files;
}

export function encodeFullProCompileFailure(files) {
  const verified = verifyFullProCompileFailure(files), blobs = new Map(), pins = {};
  for (const [name, bytes] of [...files].sort(([a],[b]) => a.localeCompare(b))) {
    const stored = gzipSync(bytes), hash = sha(bytes), file = hash+'.gz';
    blobs.set(file,stored); pins[name] = {file, bytes:bytes.length, sha256:hash, storedBytes:stored.length, storedSha256:sha(stored)};
  }
  return {index:{schemaVersion:1, kind:'full-pro-compile-failure', verified, pins}, blobs};
}

export function decodeFullProCompileFailure(index, readBlob) {
  assert.equal(index.schemaVersion, 1); assert.equal(index.kind, 'full-pro-compile-failure');
  assert.ok(index.pins && typeof index.pins === 'object' && !Array.isArray(index.pins));
  assert.ok(Object.keys(index.pins).length <= MAX_COUNT);
  const files = new Map(); let total = 0;
  for (const [name, pin] of Object.entries(index.pins)) {
    safe(name); assert.match(pin.sha256, /^[a-f0-9]{64}$/); assert.equal(pin.file, pin.sha256+'.gz');
    assert.match(pin.storedSha256, /^[a-f0-9]{64}$/);
    for (const n of [pin.bytes, pin.storedBytes]) assert.ok(Number.isSafeInteger(n) && n > 0 && n <= MAX_FILE);
    total += pin.bytes; assert.ok(total <= MAX_TOTAL);
    const stored = readBlob(pin.file); assert.ok(Buffer.isBuffer(stored));
    assert.equal(stored.length,pin.storedBytes); assert.equal(sha(stored),pin.storedSha256);
    const bytes = gunzipSync(stored,{maxOutputLength:pin.bytes});
    assert.equal(bytes.length,pin.bytes); assert.equal(sha(bytes),pin.sha256); files.set(name,bytes);
  }
  assert.deepEqual(verifyFullProCompileFailure(files), index.verified); return files;
}

export function packFullProCompileFailure(folder, logPath, output) {
  const {index,blobs} = encodeFullProCompileFailure(readFullProCompileFailureSource(folder,logPath));
  mkdirSync(output); mkdirSync(join(output,'blobs'));
  for (const [file,bytes] of blobs) writeFileSync(join(output,'blobs',file),bytes,{flag:'wx'});
  writeFileSync(join(output,'index.json'),JSON.stringify(index,null,2)+'\n',{flag:'wx'});
  return index;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length,5,'Usage: node tools/pack-full-pro-compile-failure.mjs SOURCE LOG NEW_OUTPUT');
  const index = packFullProCompileFailure(...process.argv.slice(2));
  console.log(JSON.stringify(index.verified));
}
