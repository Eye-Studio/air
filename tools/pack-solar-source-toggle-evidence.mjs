import {createHistoricalRadiometricV2Provider} from '../tests/helpers/historical-radiometric-provider.mjs';
import assert from 'node:assert/strict';
import {readFile,readdir,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {solarSourcePacket} from '../tests/helpers/solar-source-packet.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const lf=s=>s.toString().replaceAll('\r\n','\n');

export const SOLAR_ARCHIVED_HISTORICAL_PARENT='4c6b8f30f^';
/** Byte-identical to `git show 4c6b8f30f^:<path>` for the four sources that drifted after capture. */
export const SOLAR_ARCHIVED_SOURCE_MANIFEST={
  'rhi/webgpu-uniforms.js':'01b44d783c65cd223ea67ff53371f5255f2c6ff4dae7578277b22aaffca0751c',
  'shaders/webgpu/ray-atmosphere-cooperative.js':'d7f78ca2d64aee935ed116eb28321c473bbf75d2a69ea4722f87337ed3af910f',
  'shaders/webgpu/ray-sky.js':'cf41570e4a8062f911a14e8e5c690ab3474a8f8d9805603c7ffe7b935838a7db',
  'shaders/webgpu/ray-header.js':'1f71fdc0d35bcc63de19f4b5b1497541c762a4d4f758fbda42a3471f85042f5d',
};
export const SOLAR_OUTPUT_WITNESS='Solar source toggle output witnesses';
export const SOLAR_ARCHIVED_ZIP_SHA256='8eae27f0c122e444f1beb927380c34b6932ad768d2bf17e88fa3fce76ba45b0c';

export async function verifySolarSourceToggle(read,{archivedReplay=false}={}) {
  assert.equal(typeof archivedReplay,'boolean');
  assert.equal(Object.keys(SOLAR_ARCHIVED_SOURCE_MANIFEST).length,4);
  const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  for(const [name,pin]of Object.entries(report.pins)) {
    const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
    if(!name.startsWith('source-'))continue;
    const path=name.slice(7).replaceAll('__','/');
    if(archivedReplay&&Object.hasOwn(SOLAR_ARCHIVED_SOURCE_MANIFEST,path)) {
      assert.equal(sha(lf(bytes)),SOLAR_ARCHIVED_SOURCE_MANIFEST[path],`Archived snapshot ${path}`);
      continue;
    }
    const current=lf(await readFile(new URL('../'+path,import.meta.url)));
    if(lf(bytes)!==current)assert.fail(`Fresh capture requires current source snapshot: ${path}`);
  }
  const h=await loadRayTransport('direct'),raw=h.ray,ray=createHistoricalRadiometricV2Provider(raw);
  const scalar=(await read('probe/scalar.wgsl')).toString(),coop=(await read('probe/cooperative.wgsl')).toString();
  for(const source of [raw.createRayAtmosphereWGSL(),ray.createRaySkyWGSL(),
    raw.createAtmosphereResolvedSkyWGSL('resolvedSky',{stellarRadiometry:true})])assert.ok(scalar.includes(source));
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
      assert.deepEqual(output['off-'+name],output['zero-'+name],`${SOLAR_OUTPUT_WITNESS}: off-zero identity (${scene}-${name})`);
      assert.deepEqual(output['on-'+name],output['old-on-'+name],`${SOLAR_OUTPUT_WITNESS}: on-old-on identity (${scene}-${name})`);
    }
    for(let i=0;i<4;i++)for(let k=0;k<4;k++) {
      const at=i*48+k*4,off=output['off-scalar'].readFloatLE(at),on=output['on-scalar'].readFloatLE(at);
      assert.ok(Number.isFinite(off)&&Number.isFinite(on),`${SOLAR_OUTPUT_WITNESS}: finite samples (${scene})`);
      assert.ok(Math.abs(off-output['off-cooperative'].readFloatLE(at))<2e-6,`${SOLAR_OUTPUT_WITNESS}: scalar-cooperative off (${scene})`);
      assert.ok(Math.abs(on-output['on-cooperative'].readFloatLE(at))<2e-6,`${SOLAR_OUTPUT_WITNESS}: scalar-cooperative on (${scene})`);
      if(k===3){assert.equal(off,on,`${SOLAR_OUTPUT_WITNESS}: extinction channel (${scene})`);if(off>0)extinctionWitnesses++;}
      else{assert.equal(off,0,`${SOLAR_OUTPUT_WITNESS}: disabled solar RGB (${scene})`);if(on>0)solarWitnesses++;}
    }
    for(let i=0;i<4;i++)for(let k=0;k<3;k++) {
      const at=i*48+16+k*4,v=output['off-scalar'].readFloatLE(at);
      assert.ok(Number.isFinite(v)&&v>0,`${SOLAR_OUTPUT_WITNESS}: off atmosphere (${scene})`);
      const alpha=output['off-scalar'].readFloatLE(i*48+12);
      assert.ok(Math.abs(v-[.1,.3,.7][k]*(1-alpha))<1e-6,`${SOLAR_OUTPUT_WITNESS}: off extinction shape (${scene})`);
      assert.ok(Math.abs(v-output['off-scalar'].readFloatLE(at+16))<2e-6,`${SOLAR_OUTPUT_WITNESS}: off channel symmetry (${scene})`);
      oldOffDifference=Math.max(oldOffDifference,Math.abs(v-output['old-off-scalar'].readFloatLE(at)));
    }
    assert.ok(oldOffDifference>.01,`${SOLAR_OUTPUT_WITNESS}: old-off HDR delta (${scene})`);
    if(scene==='ground'){assert.equal(extinctionWitnesses,4,`${SOLAR_OUTPUT_WITNESS}: ground extinction`);assert.equal(solarWitnesses,12,`${SOLAR_OUTPUT_WITNESS}: ground solar`);}
    results.push({scene,oldOffDifference,extinctionWitnesses,solarWitnesses});
  }
  assert.deepEqual(results,report.results,`${SOLAR_OUTPUT_WITNESS}: summary ledger`);return results;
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
