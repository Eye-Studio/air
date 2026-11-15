import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {readRocketSunElevationCapture} from './rocket-sun-elevation-evidence.mjs';
import {validateAtmosphereBudgetPair} from './atmosphere-budget-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function readQualifiedAtmosphereSync(directory,{read=name=>readFile(resolve(directory,name))}={}){
  const capture=await readRocketSunElevationCapture('',{budgeted:true,read});
  const canonical=await read('probe/budget-canonical-atmosphere.wgsl');
  const candidate=await read('probe/budget-candidate-atmosphere.wgsl');
  const h=await loadRayTransport('direct');
  const rebuilt=h.window.EngineWgslModuleSelector.selectStageModuleSource(
    h.window.EngineAtmosphereQueryBudget.build(canonical.toString(),1e-4),'atmosphereMain');
  assert.equal(rebuilt,candidate.toString(),'Executed candidate must match the shared builder');
  const provenance=JSON.parse(await read('probe/source-provenance.json'));
  assert.ok(provenance.files.some(f=>f.relativePath==='shaders/webgpu/ray-atmosphere-query-budget.js'
    &&f.sha256==='fec78cdecf31c689cba11120e4c0a50cafdad4dc9e8565379dcce462f795eca6'));
  const pairs=[],states=[];
  for(const state of [...capture.baseline,...capture.states]){
    const name=state.elevation===undefined?'view-'+state.name:'sun-'+state.elevation+'-'+state.name;
    const report=JSON.parse(await read('probe/hdr-'+name+'.json'));
    const [baseline,output]=await Promise.all(['canonical','candidate'].map(role=>read('probe/hdr-'+name+'-'+role+'.bin')));
    const pair=validateAtmosphereBudgetPair({name,report,baseline,candidate:output,canonicalSource:canonical,candidateSource:candidate});
    pairs.push({name,exact:pair.exact});
    states.push({name,frameMs:state.gpu.medianMs,atmosphereMs:state.passes['pro-atmosphere'].medianMs});
  }
  assert.equal(pairs.length,12);assert.ok(pairs.every(p=>p.exact));
  return {pairs,states,allHdrExact:true,sourceCompatible:true,performanceAccepted:false,
    limits:'Current-source compatibility and same-frame HDR only; sequential costs are not paired speedup, ordinary browser FPS or native runtime acceptance.'};
}

export async function archiveQualifiedAtmosphereSync(input,output){
  const result=await readQualifiedAtmosphereSync(input),files={},blobs={};
  async function walk(prefix=''){
    for(const entry of await readdir(join(input,prefix),{withFileTypes:true})){
      assert.ok(!entry.isSymbolicLink());const name=prefix?prefix+'/'+entry.name:entry.name;
      if(entry.isDirectory())await walk(name);
      else {assert.ok(entry.isFile());const bytes=await readFile(join(input,name)),hash=sha(bytes);
        files[name]={sha256:hash,bytes:bytes.length};blobs[hash]??={base64:bytes.toString('base64'),bytes:bytes.length};}
    }
  }
  await walk();
  const replay=await readQualifiedAtmosphereSync('',{read:async name=>{
    const ref=files[name];assert.ok(ref);const bytes=Buffer.from(blobs[ref.sha256].base64,'base64');
    assert.equal(bytes.length,ref.bytes);assert.equal(sha(bytes),ref.sha256);return bytes;
  }});assert.deepEqual(replay,result);
  const packed=gzipSync(Buffer.from(JSON.stringify({schema:1,parents:[],cases:{rhi:{files}},blobs})),{level:9});
  const manifest={schema:1,parents:[],bytes:packed.length,sha256:sha(packed),result};
  await mkdir(output,{recursive:true});await writeFile(join(output,'capture.json.gz'),packed,{flag:'wx'});
  await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return {bytes:manifest.bytes,sha256:manifest.sha256,result};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,4);
  console.log(JSON.stringify(await archiveQualifiedAtmosphereSync(resolve(process.argv[2]),resolve(process.argv[3]))));
}
