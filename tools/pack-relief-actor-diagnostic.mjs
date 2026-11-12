import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {reliefActorDiagnosticShader,checkActorDiagnostic} from './relief-actor-diagnostic-source.mjs';
import {reliefCoordinateDiagnosticShader,checkCoordinateDiagnostic} from './relief-coordinate-diagnostic-source.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export async function verifyActorDiagnostic(read,{coordinateDiagnostic=false,latitudeInputs=false}={}){
  assert.equal(typeof coordinateDiagnostic,'boolean');
  assert.equal(typeof latitudeInputs,'boolean');assert.ok(!latitudeInputs||coordinateDiagnostic);
  const load=n=>loadRocketEvidence(new URL('../docs/evidence/'+n+'/',import.meta.url),[]);
  const rays=load('relief-canonical-rays-20261112'),parent=load('atmosphere-query-samples-complete-20261111');
  const r=n=>rays.blob(rays.archive.cases.split.files['probe/'+n]),p=n=>parent.blob(parent.archive.cases.attribution.files['probe/'+n]);
  const report=JSON.parse(read('probe/report.json')),owner=JSON.parse(read('owner.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.equal(report.actorDiagnostic,true);assert.equal(report.canonicalGraph,true);assert.equal(report.envelopeCover,true);
  assert.equal(report.coordinateDiagnostic,coordinateDiagnostic?true:undefined);
  assert.equal(report.latitudeInputs,latitudeInputs?true:undefined);
  assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,9);
  assert.ok(read('probe/input.bin').equals(r('adaptive-input-0.bin')));
  assert.deepEqual(JSON.parse(read('probe/contexts.json')),JSON.parse(r('adaptive-ticket-0.json')));
  assert.equal(report.fieldSha256,sha(p('global-relief.bin')));
  const selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  assert.equal(read('probe/shader.wgsl').toString(),(coordinateDiagnostic?reliefCoordinateDiagnosticShader:reliefActorDiagnosticShader)(p('budget-candidate-atmosphere.wgsl').toString(),selector,{latitudeInputs}));
  assert.deepEqual(JSON.parse(read('probe/diagnostics.json')),[]);
  const result=(coordinateDiagnostic?checkCoordinateDiagnostic:checkActorDiagnostic)(read('probe/actual.bin'),273,{latitudeInputs});assert.deepEqual(report.result,result);
  const t=read('probe/timestamps.bin');assert.equal(t.length,16);const start=t.readBigUInt64LE(0),end=t.readBigUInt64LE(8);assert.ok(start>0n&&end>=start);assert.equal(report.gpuTiming.ms,Number(end-start)/1e6);
  return result;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const[input,output,failed]=process.argv.slice(2),root=resolve(input),files={};
  for(const name of ['owner.json','stdout.log','stderr.log',...(await readdir(join(root,'probe'))).map(n=>'probe/'+n)])files[name]=await readFile(join(root,name));
  const coordinateDiagnostic=JSON.parse(files['probe/report.json']).coordinateDiagnostic===true;
  const latitudeInputs=JSON.parse(files['probe/report.json']).latitudeInputs===true;
  const result=await verifyActorDiagnostic(n=>files[n],{coordinateDiagnostic,latitudeInputs});
  if(failed)for(const name of ['owner.json','stdout.log','stderr.log','probe/report.json','probe/shader.wgsl'])files['failed/'+name]=await readFile(join(resolve(failed),name));
  const archive={parents:[],blobs:{},cases:{actor:{files:{}}}};
  for(const[name,bytes]of Object.entries(files)){const hash=sha(bytes);archive.blobs[hash]={bytes:bytes.length,base64:bytes.toString('base64')};archive.cases.actor.files[name]={bytes:bytes.length,sha256:hash};}
  const bytes=gzipSync(JSON.stringify(archive),{level:9}),manifest={bytes:bytes.length,sha256:sha(bytes),parents:[],result};
  await mkdir(output);await writeFile(join(output,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(manifest));
}
