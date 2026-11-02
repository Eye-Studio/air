import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {specializeSinglePointReliefSource} from '../shaders/webgpu/single-point-relief-source.mjs';
import {fuseSinglePointTraceSample} from '../shaders/webgpu/point-sample-fusion.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const captureSHA='e5cad61f1004bc78052405d35316d7f8c435c53460d0775205e79b3d53c49820';
const shaderSHA='215294d1c1412f9a0ad2d7cffdd542112f188247f67dd3d3f6c0f4d4f403d0f8';
const inputSHA=Object.freeze({rays:'8311fe9682f6350ffc052895d5df0b7c102b1aa6b50468db07e099a4f4ab3d03',
  packet:'43e4817471b409aed519ca0523c38bb5e46a099668a10fcff4a54b3bd6285c64',
  settings:'11933bd1582b065ca5178d6113ecaf0db7954d2c33cfc91988a34b35c94474ff'});

export async function buildPointFusionSources(original){
  const {window}=await loadRayTransport('specular');
  const selector=window.EngineWgslModuleSelector;
  const specialized=specializeSinglePointReliefSource(original,selector.functionRange);
  const old=selector.functionRange(specialized,'main');
  const main=`fn main(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&queries)){return;}
  let q=queries[id.x];let ro=q.origin.xyz;let rd=q.direction.xyz;
  let t=intersectGlobalReliefDistance(ro,rd,.01,q.interval.w);
  let bodyRayOrigin=normalize(uCamPos()-uBodyCenter())*(uGravityBodyRadius()+uCameraHeight())+ro-uCamPos();
  let tangentSpeed=min(length(rd),length(cross(bodyRayOrigin,rd))/(uGravityBodyRadius()+globalRelief[4]));
  results[id.x*2u]=vec4f(t,f32(id.x),length(rd),bitcast<f32>(0x12345678u));
  results[id.x*2u+1u]=globalReliefTraceSample(ro+rd*q.interval.x,rd,tangentSpeed);
}`;
  const source=specialized.slice(0,old.start)+main+specialized.slice(old.end);
  const fused=fuseSinglePointTraceSample(source,selector.functionRange);
  return {baseline:selector.selectStageModuleSource(source,'main'),
    candidate:selector.selectStageModuleSource(fused,'main')};
}

export async function stagePointFusionFixture(input,output){
  const manifest=JSON.parse(await readFile(join(input,'fixture.json'),'utf8'));
  const original=await readFile(join(input,'root.wgsl'),'utf8');
  if(manifest.source?.captureSha256!==captureSHA||manifest.shaderSha256!==shaderSHA
      ||sha(original)!==shaderSHA||manifest.cases?.length!==1||manifest.cases[0].count!==3418){
    throw Error('Authenticated captured-root fixture identity required');
  }
  const spec=manifest.cases[0],inputs={};
  for(const name of ['rays','packet','settings']){
    const descriptor=spec[name];
    if(!descriptor||basename(descriptor.file)!==descriptor.file)throw Error('Local input file required');
    const bytes=await readFile(join(input,descriptor.file));
    if(bytes.length!==descriptor.bytes||sha(bytes)!==descriptor.sha256||sha(bytes)!==inputSHA[name])throw Error('Input hash mismatch: '+name);
    inputs[name]=bytes;
  }
  const packet=new DataView(inputs.packet.buffer,inputs.packet.byteOffset,inputs.packet.byteLength);
  const d=packet.getFloat32(60,true);
  if(packet.getFloat32(0,true)!==3||!Number.isSafeInteger(d)||d<16||d*4+160>packet.byteLength
      ||packet.getFloat32(d*4,true)!==1||packet.getFloat32((d+1)*4,true)!==0){
    throw Error('Single-v3 parent1 packet required');
  }
  if(inputs.rays.length!==3418*48||inputs.settings.length!==16)throw Error('Query ABI changed');
  const {baseline,candidate}=await buildPointFusionSources(original);
  const fixture={schema:1,entryPoint:'main',code:baseline,comparisonCode:candidate,
    buffers:[{id:'rays',path:'rays.bin',kind:'storage'},{id:'output',size:3418*32,kind:'storage'},
      {id:'settings',path:'settings.bin',kind:'uniform'},{id:'packet',path:'packet.bin',kind:'storage'}],
    groups:[[{binding:0,buffer:'rays'},{binding:1,buffer:'output'},{binding:2,buffer:'settings'},{binding:18,buffer:'packet'}]],
    dispatch:[Math.ceil(3418/32),1,1],output:'output',outputBytes:3418*32,
    completion:{strideWords:8,offsetWords:3,value:0x12345678}};
  await mkdir(output,{recursive:true});
  for(const [name,bytes] of Object.entries(inputs))await writeFile(join(output,name+'.bin'),bytes);
  const json=JSON.stringify(fixture);
  await writeFile(join(output,'fixture.json'),json);
  const {window}=await loadRayTransport('specular');
  const main=window.EngineWgslModuleSelector.functionRange(candidate,'main');
  if(new DataView(inputs.rays.buffer,inputs.rays.byteOffset,inputs.rays.byteLength).getFloat32(12,true)!==0)throw Error('Omission guard input changed');
  // Keep the real static binding closure: an empty entry point would prune
  // group0 and test an invalid encoder, not an omitted producer.
  const omitted=candidate.slice(0,main.start)+main.text.replace('{','{\n  if(queries[0].origin.w == 0.0){ return; }')+candidate.slice(main.end);
  await writeFile(join(output,'omitted-fixture.json'),JSON.stringify({...fixture,comparisonCode:omitted}));
  await writeFile(join(output,'baseline.wgsl'),baseline);
  await writeFile(join(output,'candidate.wgsl'),candidate);
  const receipt={scope:'Actual captured Expand roots and same-position TraceSample only; not scene, native-game or frame/FPS acceptance.',
    captureSHA,baselineSHA256:sha(baseline),candidateSHA256:sha(candidate),fixtureSHA256:sha(json),
    inputHashes:Object.fromEntries(Object.entries(inputs).map(([n,b])=>[n,sha(b)])),
    count:3418,words:3418*8,numericGate:'Both arms complete, finite words, exact word equality; omitted comparison producer must fail completion.',
    omittedFixtureSHA256:sha(JSON.stringify({...fixture,comparisonCode:omitted})),
    costGate:'At least 10% lower isolated median; whole-frame and startup gates remain separate.'};
  await writeFile(join(output,'receipt.json'),JSON.stringify(receipt,null,2));
  return receipt;
}

export function analyzePointFusionReport(report){
  if(report.status!=='PASS'||report.errors?.length||report.completionRecords!==3418
      ||report.words?.length!==3418*8||report.comparisonWords?.length!==3418*8){
    throw Error('Paired component completion failed');
  }
  let differences=0,invalid=0;
  const decode=new DataView(new ArrayBuffer(4));
  for(let i=0;i<report.words.length;i++){
    if(report.words[i]!==report.comparisonWords[i])differences++;
    for(const words of [report.words,report.comparisonWords]){
      decode.setUint32(0,words[i],true);if(!Number.isFinite(decode.getFloat32(0,true)))invalid++;
    }
    if(i%8===3&&(report.words[i]!==0x12345678||report.comparisonWords[i]!==0x12345678))throw Error('Missing completion marker');
  }
  const medians=report.timing?.medianPerDispatchMs;
  if(!Array.isArray(medians)||medians.length!==2||medians.some(x=>!Number.isFinite(x)||x<=0))throw Error('Paired timestamps missing');
  const timing=report.timing;
  if(timing.batch!==8||timing.samples!==16||timing.warmup!==4||timing.rawMs?.length!==2
      ||timing.order?.length!==16||!Number.isFinite(timing.timestampPeriodNs)||timing.timestampPeriodNs<=0){
    throw Error('Incomplete paired timing');
  }
  for(let arm=0;arm<2;arm++){
    const raw=timing.rawMs[arm];
    if(raw?.length!==16||raw.some(v=>!Number.isFinite(v)||v<=0))throw Error('Invalid raw GPU durations');
    const sorted=raw.slice().sort((a,b)=>a-b),median=(sorted[7]+sorted[8])/16;
    if(Math.abs(median-medians[arm])>1e-12)throw Error('Reported median differs from raw timestamps');
  }
  for(let n=0;n<16;n++)if(timing.order[n]?.length!==2||timing.order[n][0]!==n%2||timing.order[n][1]!==1-n%2)throw Error('Paired order changed');
  return {scope:'Isolated supplied root/query kernels, NOT frame time or FPS',differences,invalid,
    numericPass:differences===0&&invalid===0,medianMs:medians,ratio:medians[1]/medians[0],
    costPass:medians[1]<=medians[0]*.9};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [command,a,b]=process.argv.slice(2);
  if(command==='stage'&&a&&b)console.log(JSON.stringify(await stagePointFusionFixture(resolve(a),resolve(b)),null,2));
  else if(command==='analyze'&&a)console.log(JSON.stringify(analyzePointFusionReport(JSON.parse(await readFile(a,'utf8'))),null,2));
  else throw Error('Usage: point-sample-fusion-fixture.mjs stage <authenticated-root-fixture-dir> <out-dir> | analyze <report>');
}
