import {createHistoricalRadiometricV2Provider} from '../tests/helpers/historical-radiometric-provider.mjs';
import {restoreSkyCameraAdmissionIfPresent} from '../tests/helpers/historical-sky-camera-admission.mjs';
import assert from 'node:assert/strict';
import {readFile,readdir,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {solarSourcePacket} from '../tests/helpers/solar-source-packet.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

export async function verifySolarSourceToggle(read) {
  const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  for(const [name,pin]of Object.entries(report.pins)) {
    const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
    if(name.startsWith('source-')) {
      const path=name.slice(7).replaceAll('__','/');
      const current=await readFile(new URL('../'+path,import.meta.url));
      assert.equal(bytes.toString().replaceAll('\r\n','\n'),restoreSkyCameraAdmissionIfPresent(current.toString()).replaceAll('\r\n','\n'),path);
    }
  }
  const h=await loadRayTransport('direct'),raw=h.ray,ray=createHistoricalRadiometricV2Provider(raw);
  const scalar=(await read('probe/scalar.wgsl')).toString(),coop=(await read('probe/cooperative.wgsl')).toString();
  for(const source of [raw.createRayAtmosphereWGSL(),ray.createRaySkyWGSL(),
    restoreSkyCameraAdmissionIfPresent(raw.createAtmosphereResolvedSkyWGSL('resolvedSky',{stellarRadiometry:true}))])assert.ok(scalar.includes(source));
  for(const source of [raw.createAtmosphereQuadratureWGSL(),raw.createAtmosphereCooperativeEntryWGSL()])assert.ok(coop.includes(source));
  const results=[];
  for(const [scene,height,air]of [['ground',2,1],['orbit',200000,1],['vacuum',2,0]]) {
    const output={};
    for(const [variant,enableSun,sunIntensity,legacy]of [
      ['old-off',0,36,true],['off',0,36,false],['zero',1,0,false],['on',1,36,false],['old-on',1,36,true]]) {
      const {uniformData:expected}=solarSourcePacket({enableSun,sunIntensity,enableAtmosphere:air},{legacy});
      const packet=await read(`probe/${scene}-${variant}-packet.bin`);
      assert.deepEqual(packet,Buffer.from(expected.buffer));
      const compact=new Float32Array([...expected.slice(44,48),...expected.slice(48,52),...expected.slice(40,44),height,0,0,0]);
      assert.deepEqual(await read(`probe/${scene}-${variant}-frame.bin`),Buffer.from(compact.buffer));
      for(const name of ['scalar','cooperative']) {
        output[variant+'-'+name]=await read(`probe/${scene}-${variant}-${name}.bin`);
        assert.equal(output[variant+'-'+name].length,192);
      }
    }
    let oldOffDifference=0,extinctionWitnesses=0,solarWitnesses=0;
    for(const name of ['scalar','cooperative']) {
      assert.deepEqual(output['off-'+name],output['zero-'+name]);
      assert.deepEqual(output['on-'+name],output['old-on-'+name]);
    }
    for(let i=0;i<4;i++)for(let k=0;k<4;k++) {
      const at=i*48+k*4,off=output['off-scalar'].readFloatLE(at),on=output['on-scalar'].readFloatLE(at);
      assert.ok(Number.isFinite(off)&&Number.isFinite(on));
      assert.ok(Math.abs(off-output['off-cooperative'].readFloatLE(at))<2e-6);
      assert.ok(Math.abs(on-output['on-cooperative'].readFloatLE(at))<2e-6);
      if(k===3){assert.equal(off,on);if(off>0)extinctionWitnesses++;}
      else{assert.equal(off,0);if(on>0)solarWitnesses++;}
    }
    for(let i=0;i<4;i++)for(let k=0;k<3;k++) {
      const at=i*48+16+k*4,v=output['off-scalar'].readFloatLE(at);
      assert.ok(Number.isFinite(v)&&v>0);
      const alpha=output['off-scalar'].readFloatLE(i*48+12);
      assert.ok(Math.abs(v-[.1,.3,.7][k]*(1-alpha))<1e-6);
      assert.ok(Math.abs(v-output['off-scalar'].readFloatLE(at+16))<2e-6);
      oldOffDifference=Math.max(oldOffDifference,Math.abs(v-output['old-off-scalar'].readFloatLE(at)));
    }
    assert.ok(oldOffDifference>.01);
    if(scene==='ground'){assert.equal(extinctionWitnesses,4);assert.equal(solarWitnesses,12);}
    results.push({scene,oldOffDifference,extinctionWitnesses,solarWitnesses});
  }
  assert.deepEqual(results,report.results);return results;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [source,destination]=process.argv.slice(2),files={};assert.ok(source&&destination);
  async function walk(relative='') {
    for(const entry of await readdir(join(source,relative),{withFileTypes:true})) {
      const name=(relative?relative+'/':'')+entry.name;
      if(entry.isDirectory())await walk(name);else files[name]=await readFile(join(source,name));
    }
  }
  await walk();const summary=await verifySolarSourceToggle(async name=>{assert.ok(files[name],name);return files[name];});
  await mkdir(destination,{recursive:true});const zip=Buffer.from(zipSync(files,{level:9}));
  await writeFile(join(destination,'gpu.zip'),zip);await writeFile(join(destination,'summary.json'),JSON.stringify(summary,null,2));
  console.log(JSON.stringify({bytes:zip.length,sha256:sha(zip),summary}));
}
