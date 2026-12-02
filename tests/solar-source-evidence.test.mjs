import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {
  verifySolarSourceToggle,
  SOLAR_ARCHIVED_SOURCE_MANIFEST,
  SOLAR_ARCHIVED_HISTORICAL_PARENT,
  SOLAR_ARCHIVED_ZIP_SHA256,
  SOLAR_OUTPUT_WITNESS,
} from '../tools/pack-solar-source-toggle-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const archiveUrl=new URL('../docs/evidence/solar-source-toggle-20261110/gpu.zip',import.meta.url);

test('archived Solar manifest literals match git parent for the four drifted sources when git object exists',()=>{
  for(const [path,expected]of Object.entries(SOLAR_ARCHIVED_SOURCE_MANIFEST)) {
    let object;
    try{object=execFileSync('git',['show',`${SOLAR_ARCHIVED_HISTORICAL_PARENT}:${path}`]);}
    catch{continue;}
    assert.equal(sha(object),expected,path);
  }
});

test('immutable archived gpu.zip replays GPU numerics with historical source manifest only on four drifted files',async()=>{
  const archive=await readFile(archiveUrl);
  assert.equal(sha(archive),SOLAR_ARCHIVED_ZIP_SHA256);
  const files=unzipSync(archive),read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
  for(const [path,expected]of Object.entries(SOLAR_ARCHIVED_SOURCE_MANIFEST)) {
    const pin=path.replaceAll('/','__');
    const bytes=Buffer.from(files['probe/source-'+pin]);
    assert.equal(sha(bytes.toString().replaceAll('\r\n','\n')),expected,`Archive pin ${path}`);
  }
  const result=await verifySolarSourceToggle(read,{archivedReplay:true});
  assert.equal(result.length,3);
});

test('fresh verifier requires current source equality for every pinned source snapshot',async()=>{
  const files=unzipSync(await readFile(archiveUrl));
  const read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
  await assert.rejects(()=>verifySolarSourceToggle(read),/Fresh capture requires current source snapshot:/);
});

test('a rehashed bright disabled atmosphere cannot pass GPU output witnesses',async()=>{
  const files=unzipSync(await readFile(archiveUrl));
  const read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
  const name='ground-off-scalar.bin',bytes=Buffer.from(await read('probe/'+name));bytes.writeFloatLE(1,0);
  const report=JSON.parse(await read('probe/report.json'));report.pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifySolarSourceToggle(key=>key==='probe/'+name?bytes:
    key==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(key),{archivedReplay:true}),
    err=>err instanceof assert.AssertionError&&String(err.message).includes(SOLAR_OUTPUT_WITNESS));
});
