import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';

const root = new URL('../docs/evidence/staged-sky-indirect-20261109/', import.meta.url);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = bytes => JSON.parse(bytes);
const limit = 32*1024*1024;
const index = json(readFileSync(new URL('index.json', root)));
const stages = ['classify','traceLane','hitGather','hitRoot','hitResolve','viewGather','volumeGather','resolve'];
const reportHashes = {
  cost:'7ac9146eb954db954662d6dd5474e06df335612baba5a05edfd0cc8d52c273d2',
  affinity:'7270aab416c1014e0d3a056fffd56a25a92e28c22b873dd487fb0250ff5711c7'};
const sourceDivergence = {
  'source-rhi__webgpu-staged-point-sky-indirect.mjs':[
    '429ecfd1b17f0fb2800ed710e1bfaa1aebb6d78bf509a4ce92a66e37814b3319',
    'f31225736b345e09283eccca31b5c3ecea04deb7b9bf1c5c08e88727cd56f8d2'],
  'source-tools__helpers__retained-indirect-gpu-inputs.mjs':[
    '45f50f0f0f1614853270136d34e68841c14fdd801970fbd83deea2c907785b85',
    '174fda40fa75232ce6eb4f08bffaba4b255e78334c3b1c37af680e85b1f8d743'],
  'source-tools__staged-sky-frame-cost-gpu.mjs':[
    'cdb13060e6233cda7cf382e8898ad7d57058eb9cb7db08f0f186199905bb5143',
    '354c4d8602f64496e9d05d80ec7d691e3fae63bdd855fdf33863ee9e7ea19ffc'],
  'source-tools__helpers__staged-sky-affinity.mjs':[
    null,'3ea8d8e33effa392fb5b167b4515dbb7a0795076795c93d40fda0eda8e823a0c']};
const cache = new Map();
function read(pin) {
  assert.match(pin.sha256, /^[a-f0-9]{64}$/);assert.match(pin.storedSha256, /^[a-f0-9]{64}$/);
  assert.ok(pin.file === `blobs/${pin.sha256}.gz`
    || pin.file === `../indirect-primary-frame-20261109/blobs/${pin.sha256}.gz`);
  assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes >= 0 && pin.bytes <= limit);
  assert.ok(Number.isSafeInteger(pin.storedBytes) && pin.storedBytes > 0 && pin.storedBytes <= limit);
  if (cache.has(pin.sha256)) {assert.deepEqual(pin, cache.get(pin.sha256).pin);return cache.get(pin.sha256).bytes;}
  const stored = readFileSync(new URL(pin.file, root));
  assert.equal(stored.length, pin.storedBytes);assert.equal(sha(stored), pin.storedSha256);
  const bytes = gunzipSync(stored, {maxOutputLength:limit});
  assert.equal(bytes.length, pin.bytes);assert.equal(sha(bytes), pin.sha256);
  cache.set(pin.sha256, {pin, bytes});return bytes;
}
const runs = Object.fromEntries(Object.entries(index.runs).map(([label, run]) => [label,
  new Map(Object.entries(run.artifacts).map(([name,pin]) => {
    assert.match(name, /^[a-zA-Z0-9_.-]+$/);return [name,read(pin)];
  }))]));
const report = label => json(runs[label].get('report.json'));
const text = (label, name) => runs[label].get(name).toString().replaceAll('\r\n','\n');
const finite = (v, positive=false) => assert.ok(typeof v === 'number' && Number.isFinite(v) && (positive ? v>0 : v>=0));

// Independent F16 decode and reduction: no production comparator or GPU imports.
function half(word) {
  const exponent = word>>>10&31, mantissa = word&1023;
  assert.notEqual(exponent,31,'Nonfinite/poison output');
  return (word&32768?-1:1)*(exponent?(1+mantissa/1024)*2**(exponent-15):mantissa*2**-24);
}
function accuracy(reference, candidate, material) {
  assert.equal(reference.length,512*320*8);assert.equal(candidate.length,reference.length);assert.equal(material.length,reference.length);
  const groups = Object.fromEntries(['all','floor','house','other'].map(k => [k,{pixels:0,energy:0,difference:0,maxRelative:0,changed:0}]));
  for (let pixel=0;pixel<512*320;pixel++) {
    const flags=half(material.readUInt16LE(pixel*8+4)),id=half(material.readUInt16LE(pixel*8+6));
    assert.ok(Number.isInteger(flags)&&flags>=0&&Number.isFinite(id));
    const kind=flags&1?'floor':flags===0&&id<0?'house':'other';
    for (const key of ['all',kind]) groups[key].pixels++;
    for (let c=0;c<4;c++) {
      const at=pixel*8+c*2,a=reference.readUInt16LE(at),b=candidate.readUInt16LE(at),x=half(a),y=half(b);
      finite(x);finite(y);
      if(c===3){assert.equal(a,b);assert.equal(x,7.25);continue;}
      for(const key of ['all',kind]){const g=groups[key];g.energy+=x;g.difference+=Math.abs(x-y);
        g.maxRelative=Math.max(g.maxRelative,Math.abs(x-y)/Math.max(x,.01));if(a!==b)g.changed++;}
    }
  }
  for(const g of Object.values(groups)){
    finite(g.energy,true);finite(g.difference);finite(g.maxRelative);
    g.relativeL1=g.difference/g.energy;
    g.passed=g.pixels>50&&g.energy>1e-4&&g.relativeL1<=.02&&g.maxRelative<=.05;
  }
  return {groups,limits:{relativeL1:.02,maxRelative:.05,darkFloor:.01},passed:Object.values(groups).every(g=>g.passed)&&groups.all.changed>50};
}
function table(bytes) {
  assert.equal(bytes.length,64*32*16);
  for(let at=0;at<bytes.length;at+=16){for(let c=0;c<3;c++)finite(bytes.readFloatLE(at+c*4));assert.equal(bytes.readFloatLE(at+12),1);}
}
function drained(s) {
  assert.equal(s.ready,false);assert.equal(s.closed,true);assert.equal(s.failure,null);
  if(s.producer){assert.equal(s.pendingEncoders,0);drained(s.producer);drained(s.consumer);return;}
  assert.deepEqual(s.errors,[]);assert.equal(s.pendingEncoders,0);assert.equal(s.liveTickets,0);
  if('slots' in s){assert.equal(s.slots,0);assert.equal(s.busySlots,0);assert.equal(s.lost,false);}
  else{assert.equal(s.geometryEntries,0);assert.equal(s.frameSlots,0);assert.equal(s.deviceLost,false);}
}

test('both executed reports and every raw/source/compressed artifact authenticate without current-source substitution', () => {
  assert.equal(index.version,1);assert.equal(index.decision,'experimental-only');
  assert.deepEqual(Object.keys(index.runs),['cost','affinity']);assert.equal(index.limits.length,5);
  const prior=json(read(index.support['prior-primary-index.json']));
  for(const label of ['cost','affinity']) {
    const files=runs[label],r=report(label);assert.equal(sha(files.get('report.json')),reportHashes[label]);
    assert.equal(r.executionPassed,true);assert.equal(r.accuracyPassed,true);assert.deepEqual(r.errors,[]);
    assert.deepEqual([...files.keys()].sort(),[...Object.keys(r.pins),'report.json','completed.json','progress.json','stdout.log','stderr.log'].sort());
    for(const [name,pin] of Object.entries(r.pins)){assert.equal(files.get(name).length,pin.bytes);assert.equal(sha(files.get(name)),pin.sha256);}
    assert.equal(files.get('stdout.log').length,0);assert.equal(files.get('stderr.log').length,0);
    assert.deepEqual(json(files.get('completed.json')),r.compiles.filter(c=>!c.reused));
    drained(r.statuses.exact);drained(r.statuses.field);
  }
  const pins=[...cache.values()].map(v=>v.pin),local=pins.filter(p=>p.file.startsWith('blobs/'));
  assert.equal(index.blobs,pins.length);assert.equal(index.localBlobs,local.length);assert.equal(index.reusedBlobs,pins.length-local.length);
  assert.equal(index.localStoredBytes,local.reduce((n,p)=>n+p.storedBytes,0));
  assert.equal(index.referencedStoredBytes,pins.reduce((n,p)=>n+p.storedBytes,0));assert.ok(index.reusedBlobs>0);
  assert.deepEqual(readdirSync(new URL('blobs/',root)).sort(),local.map(p=>`${p.sha256}.gz`).sort());
  for(const p of pins.filter(p=>p.file.startsWith('../')))assert.ok(Object.values(prior.runs).some(r=>Object.values(r.artifacts).some(q=>
    q.sha256===p.sha256&&q.bytes===p.bytes&&q.storedBytes===p.storedBytes&&q.storedSha256===p.storedSha256)));
});

test('cost and affinity preserve distinct executed host generations and the same shader/physical input bytes', () => {
  const sources=[...new Set([...runs.cost.keys(),...runs.affinity.keys()].filter(n=>n.startsWith('source-')))];
  const changed=sources.filter(n=>!runs.cost.has(n)||!runs.affinity.has(n)||!runs.cost.get(n).equals(runs.affinity.get(n)));
  assert.deepEqual(changed.sort(),Object.keys(sourceDivergence).sort(),'Unreviewed executed-source divergence');
  const appendix=readFileSync(new URL('README.md',root),'utf8');
  assert.ok(appendix.includes('Appendix: Source Divergence'));
  for(const [name,hashes]of Object.entries(sourceDivergence))for(const [i,label]of ['cost','affinity'].entries()){
    if(hashes[i]===null)assert.equal(runs[label].has(name),false);
    else{assert.equal(sha(runs[label].get(name)),hashes[i]);assert.ok(appendix.includes(hashes[i]));}
  }
  const composer='source-rhi__webgpu-staged-point-sky-indirect.mjs',helper='source-tools__helpers__retained-indirect-gpu-inputs.mjs',driver='source-tools__staged-sky-frame-cost-gpu.mjs';
  assert.doesNotMatch(text('cost',composer),/completions=new WeakMap|const owned=/);
  assert.match(text('affinity',composer),/completions=new WeakMap/);assert.match(text('affinity',composer),/uniforms:data\?\.frame\?\?owned.uniforms/);
  assert.doesNotMatch(text('cost',helper),/Retained camera\/reference frame drift/);
  assert.match(text('affinity',helper),/Retained camera\/reference frame drift/);
  assert.doesNotMatch(text('cost',driver),/const watchdog=/);assert.match(text('affinity',driver),/const watchdog=setTimeout/);
  const affinity=text('affinity','source-tools__helpers__staged-sky-affinity.mjs');
  for(const witness of ['subarray(0,124)','caller.fill(0)','owner.afterSubmit(encoder),done','assert.notDeepEqual(tables[0],tables[1]'])assert.ok(affinity.includes(witness));
  for(const name of runs.cost.keys())if(name.endsWith('.wgsl')||name.endsWith('-request.json')||name.startsWith('input-')||name.startsWith('scene-')
    ||['frame.bin','fixture.json','descriptor.json','material.bin','source-engine__render__point-sky-domain-input.mjs',
      'source-engine__render__sky-indirect-frame.mjs','source-rhi__webgpu-point-sky-producer.mjs','source-rhi__webgpu-indirect-continuation.mjs'].includes(name))
    assert.deepEqual(runs.cost.get(name),runs.affinity.get(name),name);
});

test('both authenticated retained bases have zero RGB words and separately retained alpha', () => {
  assert.equal(index.limits[1],'Accuracy is indirect-only composed RGBA16F output over authenticated zero-RGB base inputs against exact staged transport, not an independent monolithic oracle.');
  for(const label of ['cost','affinity']){
    const base=runs[label].get('input-8.bin');assert.equal(base.length,512*320*8);
    for(let at=0;at<base.length;at+=8){
      for(let channel=0;channel<3;channel++)assert.equal(base.readUInt16LE(at+channel*2),0,`${label} base RGB byte ${at+channel*2}`);
      assert.equal(base.readUInt16LE(at+6),18240);assert.equal(half(base.readUInt16LE(at+6)),7.25);
    }
  }
});

test('compiled request records retain entry points, layouts, reuse and compile times', () => {
  for(const label of ['cost','affinity']){
    const files=runs[label],compiles=report(label).compiles;
    const labels=[...stages.map(s=>'exact-indirect-continuation-'+s),
      ...['firstGather','firstRoot','volumeGather','resolve'].map(s=>'field-point-sky-'+s),...stages.map(s=>'field-indirect-continuation-'+s)];
    assert.deepEqual(compiles.map(c=>c.label),labels);
    for(const [i,c]of compiles.entries()){
      assert.equal(c.reused,i>=12);if(!c.reused)finite(c.ms,true);
      const request=json(files.get(c.label+'-request.json')),code=files.get(c.label+'.wgsl').toString();
      assert.ok(code.includes('fn '+request.entryPoint+'('));assert.ok(Array.isArray(request.bindGroups));
      if(i>=12){assert.deepEqual(files.get(c.label+'.wgsl'),files.get(labels[i-12]+'.wgsl'));
        assert.deepEqual(files.get(c.label+'-request.json'),files.get(labels[i-12]+'-request.json'));}
    }
  }
});

function verifyCost(files,r=report('cost')) {
  assert.equal(r.width,512);assert.equal(r.height,320);assert.equal(r.samples,6);assert.equal(r.records.length,12);
  const times=files.get('timestamps.bin');assert.equal(times.length,192);const values={exact:[],field:[]};
  for(const [i,record]of r.records.entries()){
    const pair=Math.floor(i/2),roles=pair%2?['field','exact']:['exact','field'];
    assert.equal(record.pair,pair);assert.equal(record.role,roles[i%2]);assert.equal(record.query,i*2);finite(record.cpuEncodeMs);
    const begin=times.readBigUInt64LE(i*16),end=times.readBigUInt64LE(i*16+8);assert.ok(end>begin);
    if(i)assert.ok(begin>=times.readBigUInt64LE(i*16-8));
    assert.equal(record.gpuMs,Number(end-begin)/1e6);finite(record.gpuMs,true);values[record.role].push(record.gpuMs);
    assert.deepEqual(files.get(`${record.role}-${pair}.bin`),files.get(`${record.role}-0.bin`));
  }
  for(const role of ['exact','field']){const x=values[role].sort((a,b)=>a-b);assert.equal(r[role+'Ms'],(x[2]+x[3])/2);}
  assert.deepEqual(files.get('denied-exact.bin'),files.get('exact-0.bin'));
  const result=accuracy(files.get('exact-0.bin'),files.get('field-0.bin'),files.get('input-2.bin'));
  assert.equal(result.passed,true);assert.deepEqual(result,r.accuracy);assert.deepEqual(result,json(files.get('accuracy.json')));
  table(files.get('field-table.bin'));return result;
}
test('cost raw outputs reconstruct accuracy, exact denial, twelve timestamps and warmed medians', () => {
  const r=report('cost'),result=verifyCost(runs.cost);
  assert.equal(r.exactMs,34.89792);assert.equal(r.fieldMs,28.442624000000002);
  assert.equal(result.groups.all.relativeL1,.0001009249920290742);assert.equal(result.groups.all.maxRelative,.0025884383088869713);
  assert.equal(r.before.fieldFrames,7);assert.equal(r.before.exactFrames,1);
  assert.equal(r.before.producer.geometryBuilds,1);assert.equal(r.before.producer.reuses,6);
  assert.equal(r.before.producer.liveTickets,0);assert.equal(r.before.consumer.busySlots,0);
  assert.deepEqual(json(runs.cost.get('progress.json')),{phase:'timed',pair:5,role:'exact'});
});

function crop(bytes,eye){assert.equal(bytes.length,1024*320*8);const out=Buffer.alloc(512*320*8);
  for(let y=0;y<320;y++)bytes.copy(out,y*512*8,(y*1024+eye*512)*8,(y*1024+(eye+1)*512)*8);return out;}
function verifyAffinity(files,r=report('affinity')) {
  assert.equal(r.mode,'affinity');assert.equal(r.width,512);assert.equal(r.height,320);assert.equal(r.targetWidth,1024);
  assert.deepEqual(r.callerMutation,[72,72]);assert.equal(r.callerClearedBeforeSubmit,true);assert.equal(r.sameSubmitPromise,true);
  const results=[];
  for(let eye=0;eye<2;eye++){
    const frame=files.get(`eye-${eye}-frame.bin`),d=json(files.get(`eye-${eye}-descriptor.json`));assert.equal(frame.length,512);
    for(let at=0;at<512;at+=4)assert.ok(Number.isFinite(frame.readFloatLE(at)));
    assert.equal(frame.readFloatLE(8),eye*512);assert.equal(frame.readFloatLE(43*4),36);assert.equal(d.sunIntensity,36);
    for(let i=0;i<3;i++)assert.equal(frame.readFloatLE((40+i)*4),Math.fround(d.sunDirection[i]));
    const elevation=d.sunDirection.reduce((n,v,i)=>n+v*d.up[i],0);assert.ok(Math.abs(elevation-Math.sin((eye?15:75)*Math.PI/180))<1e-12);
    for(const role of ['exact','field'])assert.ok(files.get(`${role}-eye-${eye}.bin`).equals(crop(files.get(role+'-two-views.bin'),eye)),`${role} eye ${eye} crop mismatch`);
    const result=accuracy(files.get(`exact-eye-${eye}.bin`),files.get(`field-eye-${eye}.bin`),files.get('input-2.bin'));
    assert.equal(result.passed,true);assert.deepEqual(result,r.accuracy[eye]);results.push(result);table(files.get(`eye-${eye}-table.bin`));
  }
  assert.ok(!files.get('eye-0-table.bin').equals(files.get('eye-1-table.bin')),'Stale field table');
  assert.ok(!files.get('exact-eye-0.bin').equals(files.get('exact-eye-1.bin')),'Missing changed-Sun exact response');
  const b=r.before.field;assert.equal(b.fieldFrames,2);assert.equal(b.exactFrames,0);assert.equal(b.pendingEncoders,1);
  assert.equal(b.consumer.busySlots,2);assert.equal(b.producer.liveTickets,2);assert.equal(b.producer.geometryBuilds,1);assert.equal(b.producer.reuses,1);
  return results;
}
test('affinity raw crops, changed Sun tables, owned frame witnesses and retired owner counts reconstruct', () => {
  verifyAffinity(runs.affinity);
  assert.deepEqual(runs.affinity.get('exact-eye-0.bin'),runs.cost.get('exact-0.bin'));
  assert.deepEqual(runs.affinity.get('field-eye-0.bin'),runs.cost.get('field-0.bin'));
});

test('independent evidence reductions reject corrupted timing, output, alpha and stale-table controls', () => {
  const bad=structuredClone(report('cost'));bad.records[0].gpuMs+=1;
  assert.throws(()=>verifyCost(runs.cost,bad));
  const badTimes=new Map(runs.cost),times=Buffer.from(badTimes.get('timestamps.bin'));
  times.writeBigUInt64LE(times.readBigUInt64LE(8)+1n,0);badTimes.set('timestamps.bin',times);
  assert.throws(()=>verifyCost(badTimes));
  const exact=runs.cost.get('exact-0.bin'),material=runs.cost.get('input-2.bin');
  const poison=Buffer.from(exact);poison.writeUInt16LE(0x7e00,0);assert.throws(()=>accuracy(exact,poison,material));
  const alpha=Buffer.from(exact);alpha.writeUInt16LE(0,6);assert.throws(()=>accuracy(exact,alpha,material));
  assert.equal(accuracy(exact,exact,material).passed,false,'No-op candidate must not count as active field accuracy');
  const stale=new Map(runs.affinity);stale.set('eye-1-table.bin',stale.get('eye-0-table.bin'));assert.throws(()=>verifyAffinity(stale));
  const swapped=new Map(runs.affinity);swapped.set('field-eye-1.bin',swapped.get('field-eye-0.bin'));assert.throws(()=>verifyAffinity(swapped));
  const pin=index.runs.cost.artifacts['timestamps.bin'];
  assert.throws(()=>read({...pin,file:'../../outside.gz'}));
  assert.throws(()=>read({...pin,storedSha256:'0'.repeat(64)}));
});
