import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const receipts=[
  ['docs/evidence/pooled-terrain-seams-20261116/terrain-meshes.json','c444c1479c66519c3abd475ed979e677ee57815052f150abd9cec35d8ea015b1'],
  ['docs/evidence/conforming-terrain-centroid-repair-20261116.json','8fb3a748cfcaa583ad5a903e5740f0028f66aa1372dac09e6b1e2faa510e5078'],
  ['docs/evidence/conforming-depth-field-witnesses-20261116.json','31a97f2ae94755e735f2cabf35e524baf6ccac07bcf0ea6bad941e0558cb98ec']
];
test('byte-pinned conforming JSON receipts disable checkout newline conversion',()=>{
  const attributes=readFileSync(new URL('../.gitattributes',import.meta.url),'utf8').split(/\r?\n/);
  for(const [path,hash]of receipts){
    assert.ok(attributes.includes(path+' -text'),path+' must retain exact bytes on Windows/Mac');
    assert.equal(createHash('sha256').update(readFileSync(new URL('../'+path,import.meta.url))).digest('hex'),hash,path);
  }
});

test('saved GPU root states match the successful receipt and retain four bounded pending rays',()=>{
  const bytes=readFileSync(new URL('../docs/evidence/conforming-depth-root-state-20261116.bin',import.meta.url));
  const report=JSON.parse(readFileSync(new URL('../docs/evidence/conforming-depth-root-witness-20261116.json',import.meta.url)));
  assert.equal(report.passed,true);assert.equal(bytes.length,8*144);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),report.seedSHA256);
  let pending=0,hits=0;
  for(let i=0;i<8;i++){
    const status=bytes.readUInt32LE(i*144+128),steps=bytes.readUInt32LE(i*144+132);
    assert.ok(status===0||status===1);assert.ok(steps<=1024);
    if(status===0){pending++;assert.equal(steps,1024);}
    else{hits++;assert.equal(bytes.readFloatLE(i*144+32),report.records[i].canonical);}
  }
  assert.equal(pending,4);assert.equal(hits,4);
});
