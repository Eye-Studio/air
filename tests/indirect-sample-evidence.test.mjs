import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {readIndirectSampleEvidence, verifyIndirectSampleRun,
  authenticateIndirectSampleBlob} from '../tools/pack-indirect-sample-evidence.mjs';

const root = new URL('../docs/evidence/indirect-sample-budget-20261109/', import.meta.url);
const {index, runs, pins} = readIndirectSampleEvidence(fileURLToPath(root));
const sha = b => createHash('sha256').update(b).digest('hex');
const parse = b => JSON.parse(b);
const reports = {
  original:'cb8c36f029b7ab5d1f1fe43f99e6391c791f96650b189c7d3931433a5ad8efa6',
  compact:'11e3018764ca5e45226e06031563df5695d91fcb29f37d5d4a4eaaef34acb519',
  coherent:'a3c90a93fba02d5392046fc4b36a821ff00b513dd1b4fbafb1a1f528e468f030',
  overhead:'e18fec4d3e8a04dfe531eee254af6c36268f961c093d8d2aee3b67cd95f1a9af',
};
const timing = {
  original:{four:34.603008, one:27.983872, two:30.670848},
  compact:{four:34.4064, one:26.738688, two:28.934144},
  coherent:{four:34.603008, coherent:33.980416000000005},
  overhead:{four:35.684352000000004, disabled:4.25984},
};

test('four actual reports and all pinned bytes authenticate with deduplicated sibling reuse', () => {
  assert.equal(index.decision, 'reject-default');assert.equal(index.limits.length, 6);
  for (const [label, files] of Object.entries(runs)) {
    assert.equal(sha(files.get('report.json')), reports[label]);
    assert.deepEqual(verifyIndirectSampleRun(label, files), index.runs[label].verified);
    for (const [name, hash] of Object.entries(index.runs[label].sourceGenerations)) {
      assert.equal(sha(files.get(name)), hash);
      assert.equal(parse(files.get('report.json')).pins[name].sha256, hash);
    }
    assert.equal(files.get('stdout.log').length, 0);assert.equal(files.get('stderr.log').length, 0);
  }
  const local = pins.filter(p => p.file.startsWith('blobs/'));
  assert.equal(index.blobs, pins.length);assert.equal(index.localBlobs, local.length);
  assert.equal(index.reusedBlobs, pins.length-local.length);assert.ok(index.reusedBlobs > 0);
  assert.equal(index.localStoredBytes, local.reduce((n,p) => n+p.storedBytes, 0));
  assert.equal(index.referencedStoredBytes, pins.reduce((n,p) => n+p.storedBytes, 0));
  assert.deepEqual(readdirSync(new URL('blobs/', root)).sort(), local.map(p => p.sha256+'.gz').sort());
  for (const p of pins.filter(p => p.file.startsWith('../'))) {
    const sibling = p.file.split('/')[1];
    const prior = parse(authenticateIndirectSampleBlob(index.support['prior-'+sibling+'-index.json'],
      readFileSync(new URL(index.support['prior-'+sibling+'-index.json'].file, root))));
    const candidates = [...Object.values(prior.support ?? {}), ...Object.values(prior.runs).flatMap(r => Object.values(r.artifacts))];
    assert.ok(candidates.some(q => q.file === 'blobs/'+p.sha256+'.gz' && q.sha256 === p.sha256
      && q.bytes === p.bytes && q.storedSha256 === p.storedSha256 && q.storedBytes === p.storedBytes));
  }
});

test('independent raw timestamp reduction reproduces all warmed medians', () => {
  for (const [label, files] of Object.entries(runs)) {
    const r = parse(files.get('report.json')), timestamps = files.get('timestamps.bin'), values = {};
    for (const record of r.records) {
      const begin = timestamps.readBigUInt64LE(record.query*8), end = timestamps.readBigUInt64LE((record.query+1)*8);
      assert.ok(end > begin);const ms = Number(end-begin)/1e6;assert.equal(ms, record.gpuMs);
      (values[record.role] ??= []).push(ms);
    }
    for (const [role, samples] of Object.entries(values)) {
      assert.equal(samples.length, 6);samples.sort((a,b) => a-b);
      assert.equal((samples[2]+samples[3])/2, timing[label][role]);
      assert.equal(r.timing[role], timing[label][role]);
    }
  }
});

test('all baselines and physical inputs bitmatch across distinct executed source generations', () => {
  const driver = 'source-tools__indirect-sample-budget-gpu.mjs';
  assert.equal(new Set(Object.values(runs).map(files => sha(files.get(driver)))).size, 4);
  const raw = runs.original.get('source-shaders__webgpu__indirect-sample-budget.mjs').toString();
  const compact = runs.compact.get('source-shaders__webgpu__indirect-sample-budget.mjs').toString();
  assert.doesNotMatch(raw, /pixels\[lane \/ 4u\]/);assert.match(compact, /pixels\[lane \/ 4u\]/);
  assert.doesNotMatch(runs.original.get(driver).toString(), /verifyIndirectSampleReference/);
  assert.match(runs.compact.get(driver).toString(), /verifyIndirectSampleReference/);
  for (const label of ['compact', 'coherent', 'overhead']) for (const [name, bytes] of runs.original) {
    if (/^(?:input-|scene-|four-indirect-continuation-)/.test(name) || ['frame.bin','fixture.json','material.bin','four--1.bin'].includes(name))
      assert.deepEqual(runs[label].get(name), bytes, label+'/'+name);
  }
  for (const [name, bytes] of runs.original) if (/^(?:one-|two-|partition\d--1\.bin)/.test(name) && name.endsWith('.bin'))
    assert.deepEqual(runs.compact.get(name), bytes, name);
  assert.equal(index.runs.original.verified.oracle.liveSelectorCheck, 'offline-only; original driver omitted this assertion');
  assert.equal(index.runs.compact.verified.oracle.liveSelectorCheck, 'executed and independently reconstructed');
});

test('coherent exact outputs and inactive zero-base equality are independently byte-for-byte', () => {
  for (const label of Object.keys(runs)) {
    const base = runs[label].get('input-8.bin');
    for (let at = 0; at < base.length; at += 8) {
      assert.equal(base.readUInt16LE(at), 0);assert.equal(base.readUInt16LE(at+2), 0);assert.equal(base.readUInt16LE(at+4), 0);
      assert.equal(base.readUInt16LE(at+6), 18240);
    }
  }
  for (const pair of [-1,0,1,2,3,4,5]) {
    assert.deepEqual(runs.coherent.get(`coherent-${pair}.bin`), runs.coherent.get(`four-${pair}.bin`));
    assert.deepEqual(runs.overhead.get(`disabled-${pair}.bin`), runs.overhead.get('input-8.bin'));
  }
});

// Repin mutations so the numeric controls reach the oracle instead of being
// rejected only by hashes. The original archive buffers are never mutated.
function mutate(label, names, change) {
  const files = new Map(runs[label]), r = parse(files.get('report.json'));
  for (const name of names) {
    const bytes = Buffer.from(files.get(name));change(bytes);files.set(name, bytes);
    r.pins[name] = {bytes:bytes.length, sha256:sha(bytes)};
  }
  files.set('report.json', Buffer.from(JSON.stringify(r)));return files;
}

test('hash, compressed-stream and path corruption are rejected', () => {
  const p = pins.find(p => p.file.startsWith('blobs/')), stored = readFileSync(new URL(p.file, root));
  const bad = Buffer.from(stored);bad[bad.length-1] ^= 1;
  assert.throws(() => authenticateIndirectSampleBlob(p, bad));
  assert.throws(() => authenticateIndirectSampleBlob({...p, sha256:'0'.repeat(64), file:'blobs/'+'0'.repeat(64)+'.gz'}, stored));
  assert.throws(() => authenticateIndirectSampleBlob({...p, file:'../../escape.gz'}, stored));
  const files = new Map(runs.original), image = Buffer.from(files.get('one-0.bin'));image[0] ^= 1;files.set('one-0.bin', image);
  assert.throws(() => verifyIndirectSampleRun('original', files));
});

test('repinned energy, zero-base, alpha and raw-timestamp corruption are rejected', () => {
  assert.throws(() => verifyIndirectSampleRun('original', mutate('original', ['input-8.bin'], b => b.writeUInt16LE(1, 0))), /Nonzero base RGB/);
  const twoNames = [-1,0,1,2,3,4,5].map(i => `two-${i}.bin`);
  assert.throws(() => verifyIndirectSampleRun('original', mutate('original', twoNames, b => {
    for (let at = 0; at < b.length; at += 8) for (let c = 0; c < 3; c++) b.writeUInt16LE(0, at+c*2);
  })), /two-sample selector\/energy/);
  const oneNames = [-1,0,1,2,3,4,5].map(i => `one-${i}.bin`);
  assert.throws(() => verifyIndirectSampleRun('original', mutate('original', oneNames, b => b.writeUInt16LE(0, 6))));
  assert.throws(() => verifyIndirectSampleRun('original', mutate('original', ['timestamps.bin'], b => b.writeBigUInt64LE(b.readBigUInt64LE(8)+1n, 8))));
  const files = new Map(runs.coherent), r = parse(files.get('report.json'));r.timing.four += 1;files.set('report.json', Buffer.from(JSON.stringify(r)));
  assert.throws(() => verifyIndirectSampleRun('coherent', files));
});

test('repinned missing live selection, coherent mismatch and disabled-output corruption are rejected', () => {
  const names = [-1,0,1,2,3,4,5].map(i => `one-${i}.bin`), p0 = runs.original.get('partition0--1.bin');
  assert.throws(() => verifyIndirectSampleRun('original', mutate('original', names, b => p0.copy(b))), /Live one-sample selector mismatch/);
  const coherentNames = [-1,0,1,2,3,4,5].map(i => `coherent-${i}.bin`);
  assert.throws(() => verifyIndirectSampleRun('coherent', mutate('coherent', coherentNames, b => b.writeUInt16LE(1, 0))));
  const disabledNames = [-1,0,1,2,3,4,5].map(i => `disabled-${i}.bin`);
  assert.throws(() => verifyIndirectSampleRun('overhead', mutate('overhead', disabledNames, b => b.writeUInt16LE(1, 0))));
});
