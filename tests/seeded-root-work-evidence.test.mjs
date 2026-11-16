import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import vm from 'node:vm';
import {createRasterSeedDispatches} from '../shaders/webgpu/raster-seed-dispatch.mjs';
import {instrumentSeededRootWork} from '../tools/helpers/seeded-root-work.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),zip=readFileSync(new URL('../docs/evidence/seeded-root-work-20261115.zip',import.meta.url));
assert.equal(hash(zip),'d12391b80b9eb19a1095d986dcc0aee757094be8db883b0c100cf41d1aaeb483');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const parentBytes=readFileSync(new URL('../docs/evidence/raster-seed-terrain-20261115.zip',import.meta.url)),parent=unzipSync(parentBytes);
test('work counters preserve all prior primary MRTs and exact source provenance',async()=>{
  const manifest=json('manifest.json');assert.equal(hash(parentBytes),manifest.inheritedArchiveSHA256);
  for(const[n,v]of Object.entries(manifest.references))assert.equal(hash(Buffer.from(parent[n])),v);
  const old=unzipSync(readFileSync(new URL('../docs/evidence/raster-seed-frustum-20261115.zip',import.meta.url)));
  assert.ok(read('probe/covered.bin').equals(Buffer.from(old['probe/covered.bin'])));
  const previous=await import('data:text/javascript;base64,'+read('seeded-root-work.mjs').toString('base64'));
  const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const selector=window.EngineWgslModuleSelector;
  const source=createRasterSeedDispatches(Buffer.from(parent['probe/canonical.wgsl']).toString(),selector).fallback;
  assert.equal(instrumentSeededRootWork(source,selector),previous.instrumentSeededRootWork(source,selector),
    'Optional diagnostics must preserve the archived default generated shader');
  const owner=json('owner.json');assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);assert.deepEqual(json('probe/report.json').errors,[]);
  assert.ok(read('probe/canonical-work.bin').every(v=>v===0),'Uninstrumented baseline must not claim work counts');
});
test('raw full-range cohorts expose expensive negatives and real terminal exhaustion',()=>{
  const a=Buffer.from(parent['probe/canonical.bin']),b=read('probe/covered.bin'),work=read('probe/covered-work.bin'),all=read('probe/fallback-work.bin');
  assert.equal(work.length,512*320*4);assert.equal(all.length,work.length);
  const groups={changed:[],negative:[],positive:[]};let exhausted=0,minY=320,maxY=-1;
  for(let y=0;y<320;y++)for(let x=0;x<512;x++){
    const at=y*8192+x*16,v=work.readUInt32LE((y*512+x)*4),count=v&0x7fffffff;
    assert.ok(count<=1025);
    const changed=!a.subarray(at,at+16).equals(b.subarray(at,at+16)),positive=a.readFloatLE(at+12)>0;
    groups[changed?'changed':positive?'positive':'negative'].push(count);
    if(changed)assert.ok((all.readUInt32LE((y*512+x)*4)&0x7fffffff)>0);
    if(v>>>31){exhausted++;minY=Math.min(minY,y);maxY=Math.max(maxY,y);assert.equal(positive,false);assert.equal(count,1025);}
  }
  const summarize=values=>{values.sort((a,b)=>a-b);return{n:values.length,sum:values.reduce((a,b)=>a+b,0),median:values[Math.floor(values.length/2)],p95:values[Math.floor(values.length*.95)],max:values.at(-1)};};
  assert.deepEqual(summarize(groups.changed),{n:113473,sum:0,median:0,p95:0,max:0});
  assert.deepEqual(summarize(groups.negative),{n:31685,sum:6702154,median:106,p95:1025,max:1025});
  assert.deepEqual(summarize(groups.positive),{n:18682,sum:5536898,median:222,p95:753,max:1025});
  assert.deepEqual({exhausted,minY,maxY},{exhausted:1989,minY:58,maxY:64});
});
