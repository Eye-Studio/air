import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {PNG} from 'pngjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export async function verifyStellarSkyEvidence(read) {
  const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.compiles.map(x=>x.name),['legacy','current','noStars','resolved']);
  for(const row of report.compiles)assert.ok(Number.isFinite(row.ms)&&row.ms>0);
  const blobs=new Map();
  for(const [name,pin]of Object.entries(report.pins)) {
    assert.ok(name&&!/[\\/]/.test(name)&&!name.includes('..'));
    const bytes=Buffer.from(await read('probe/'+name));assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);blobs.set(name,bytes);
  }
  const get=name=>{assert.ok(blobs.has(name),name);return blobs.get(name);};
  const cases=JSON.parse(get('cases.json'));
  assert.deepEqual(cases.map(c=>c.name),['ground-day','ground-day-occluded','ground-night','ground-twilight','orbit-day','vacuum-day','thin-air']);
  assert.equal(report.cases.length,7);
  const scale=(36*.06*Math.PI)*(2.518021002e-8/1361)/(.3*Math.PI*(.72*.105**2+1.95*.205**2)/(54*108));
  const summary=[];
  for(const [index,c]of cases.entries()) {
    const frame=get(c.name+'-frame.bin');assert.equal(frame.length,80);
    assert.equal(frame.readFloatLE(48),Math.fround(c.height));assert.equal(frame.readFloatLE(52),Math.fround(c.exposure));
    assert.equal(frame.readFloatLE(8),c.air);assert.equal(frame.readFloatLE(12),Math.fround(c.density));
    const output=Object.fromEntries(['legacy','current','noStars','resolved'].map(name=>[name,get(c.name+'-'+name+'.bin')]));
    let currentDelta=0,legacyDelta=0,nightWitnesses=0,rawStarWitnesses=0,ratioWitnesses=0;
    for(const [name,bytes]of Object.entries(output)) {
      assert.equal(bytes.length,256*128*48);
      const png=PNG.sync.read(get(c.name+'-'+name+'.png'));assert.deepEqual([png.width,png.height],[256,128]);
      for(let n=0;n<256*128;n++)for(let k=0;k<4;k++) {
        for(const layer of [0,16,32])assert.ok(Number.isFinite(bytes.readFloatLE(n*48+layer+k*4)));
        const display=bytes.readFloatLE(n*48+32+k*4);assert.ok(display>=0&&display<=1);
        assert.equal(png.data[n*4+k],Math.round(display*255));
        if(k===3)assert.equal(display,1);
      }
    }
    for(let n=0;n<256*128;n++)for(let k=0;k<3;k++) {
      const at=n*48+32+k*4,base=output.noStars.readFloatLE(at),cur=output.current.readFloatLE(at),old=output.legacy.readFloatLE(at);
      currentDelta=Math.max(currentDelta,Math.abs(Math.round(cur*255)-Math.round(base*255)));
      legacyDelta=Math.max(legacyDelta,Math.abs(Math.round(old*255)-Math.round(base*255)));
      assert.equal(Math.round(output.resolved.readFloatLE(at)*255),Math.round(cur*255));
      if(cur-base>1/255)nightWitnesses++;
      const raw=output.current.readFloatLE(n*48+16+k*4),legacy=output.legacy.readFloatLE(n*48+16+k*4);
      if(raw>1e-8)rawStarWitnesses++;
      if(legacy>1e-4){assert.ok(Math.abs(raw/legacy/scale-1)<.005);ratioWitnesses++;}
      const hdr=output.current.readFloatLE(n*48+k*4)*c.exposure;
      const display=Math.pow(Math.max(hdr/(hdr+1),0),.4545);
      assert.ok(Math.abs(display-cur)<2e-6,'Same exposure and display transfer, not an image mask');
    }
    assert.ok(rawStarWitnesses>10&&ratioWitnesses>10);
    const row={name:c.name,currentDelta,legacyDelta,nightWitnesses,rawStarWitnesses};
    assert.deepEqual(row,report.cases[index]);
    if(c.name.startsWith('ground-day')){assert.ok(currentDelta<=1);assert.ok(legacyDelta>10);}
    if(['ground-night','orbit-day','vacuum-day'].includes(c.name))assert.ok(nightWitnesses>10);
    summary.push(row);
  }
  assert.deepEqual(get('ground-day-current.bin'),get('ground-day-occluded-current.bin'),
    'Hiding only solar disk must not change stellar/atmospheric sky outside the disk');
  return {cases:summary,scale,compiles:report.compiles,
    limits:'Actual D3D12 sphere-atmosphere sky images, not a complete game view, scene/fog geometry or whole-game FPS acceptance'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [input,destination]=process.argv.slice(2),root=resolve(input),out=resolve(destination);
  const read=key=>readFile(join(root,key)),summary=await verifyStellarSkyEvidence(read),entries={};
  for(const prefix of ['', 'probe/'])for(const name of await readdir(join(root,prefix))) {
    if(!prefix&&!['owner.json','stdout.log','stderr.log'].includes(name))continue;
    entries[prefix+name]=new Uint8Array(await read(prefix+name));
  }
  entries['summary.json']=new TextEncoder().encode(JSON.stringify(summary,null,2));
  const bytes=zipSync(entries,{level:6});await mkdir(out,{recursive:true});await writeFile(join(out,'gpu.zip'),bytes,{flag:'wx'});
  console.log(JSON.stringify({bytes:bytes.length,sha256:sha(bytes),summary}));
}
