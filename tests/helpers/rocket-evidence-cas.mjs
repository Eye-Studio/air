import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';

const sha=b=>createHash('sha256').update(b).digest('hex');
/** Explicit pinned parents only; derived packets retain their original byte SHA. */
export function loadRocketEvidence(root,expectedParents){
  const manifest=JSON.parse(readFileSync(new URL('manifest.json',root)));
  const unpack=(url,ref)=>{
    const bytes=readFileSync(url);assert.equal(bytes.length,ref.bytes);assert.equal(sha(bytes),ref.sha256);
    return JSON.parse(gunzipSync(bytes,{maxOutputLength:128*1024*1024}));
  };
  const archive=unpack(new URL('capture.json.gz',root),manifest),parents=[];
  assert.deepEqual(archive.parents,manifest.parents);assert.equal(archive.parents.length,expectedParents.length);
  const records={...archive.blobs};
  for(const[i,ref]of archive.parents.entries()){
    assert.deepEqual([ref.archive,ref.sha256],expectedParents[i]);
    const parent=unpack(new URL(ref.archive,root),ref);parents.push(parent);Object.assign(records,parent.blobs);
  }
  const cache=new Map();
  function blob(ref){
    if(!cache.has(ref.sha256)){
      let bytes;
      if(ref.codec){
        assert.equal(ref.codec,'prefix-u32-patch/v1');assert.equal(ref.base.codec,undefined);
        const base=blob(ref.base);assert.ok(Number.isSafeInteger(ref.bytes)&&ref.bytes>=0&&ref.bytes<=base.length&&ref.bytes%4===0);
        assert.ok(ref.patch.length<=64);bytes=Buffer.from(base.subarray(0,ref.bytes));const seen=new Set();
        for(const[index,value]of ref.patch){
          assert.ok(Number.isInteger(index)&&index>=0&&index<ref.bytes/4&&!seen.has(index));seen.add(index);
          assert.ok(Number.isInteger(value)&&value>=0&&value<=0xffffffff);bytes.writeUInt32LE(value,index*4);
        }
      }else{
        const row=records[ref.sha256];assert.ok(row);bytes=Buffer.from(row.base64,'base64');assert.equal(bytes.length,row.bytes);
      }
      assert.equal(sha(bytes),ref.sha256);cache.set(ref.sha256,bytes);
    }
    const bytes=cache.get(ref.sha256);assert.equal(bytes.length,ref.bytes);return bytes;
  }
  return{manifest,archive,parents,blob};
}
