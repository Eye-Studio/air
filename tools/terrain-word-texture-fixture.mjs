import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {createPointHeightTextureSource} from '../shaders/webgpu/terrain-word-texture.mjs';
import {specializeSinglePointReliefSource} from '../shaders/webgpu/single-point-relief-source.mjs';
import {fuseSinglePointTraceSample} from '../shaders/webgpu/point-sample-fusion.mjs';
import {assertSinglePointReliefPacket} from '../engine/terrain/relief-source-capability.mjs';
import {executeGpuBufferFixture,readExecutedGpuBufferFixture} from './gpu-fixture-execution.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
// Actual GPU binding bytes pinned by the prior executed sector fixture. The
// older receipt's CPU packetSHA256 is NOT a hash of the rebased GPU allocation.
const CAPTURED_GPU_SHA=Object.freeze({
  'relief.bin':'13691c932b8f4b8846a9dcc481e84d13737f4647918d53488b89388cad878bbe',
  'uniforms.bin':'e081e2effcbfed6f39db2dc438a5bd4f0af604993d56c7fe76068134a2fc600d',
  'leaves.bin':'fa07b767b95b7c905ebd7d8e230d0aaae73c431b5f939c7ce742d7015e614501',
});

export function installTerrainModule(historical,current,functionRange){
  let source=historical;
  for(const match of current.matchAll(/\bfn\s+(\w+)\s*\(/g)){
    if(!new RegExp('\\bfn\\s+'+match[1]+'\\s*\\(').test(source))continue;
    const range=functionRange(source,match[1]);source=source.slice(0,range.start)+source.slice(range.end);
  }
  for(const match of current.matchAll(/\bstruct\s+(\w+)\s*\{[^}]*\}/g))
    source=source.replace(new RegExp('\\bstruct\\s+'+match[1]+'\\s*\\{[^}]*\\}'),'');
  for(const match of current.matchAll(/\bconst\s+(\w+)\s*:[^;]+;/g))
    source=source.replace(new RegExp('\\bconst\\s+'+match[1]+'\\s*:[^;]+;'),'');
  const declaration=/@group\(0\)\s*@binding\(18\)\s*var<storage,\s*read>\s*globalRelief:\s*array<f32>;/g;
  if([...source.matchAll(declaration)].length!==1)throw Error('Historical terrain binding drift');
  return source.replace(declaration,'')+'\n'+current;
}

export async function createTerrainWordTextureFixture(inputDirectory,{textureMode='mirror',rayMode='captured'}={}){
  if(!['mirror','zero'].includes(textureMode))throw Error('Texture fixture mode');
  if(!['captured','normal'].includes(rayMode))throw Error('Texture fixture ray mode');
  const files={};
  for(const name of ['receipt.json','original.json','relief.bin','uniforms.bin','leaves.bin']){
    const path=join(inputDirectory,name),limit=name==='relief.bin'?64*1024*1024:4*1024*1024;
    if((await stat(path)).size>limit)throw Error('Captured input budget');
    files[name]=await readFile(path);if(files[name].length>limit)throw Error('Captured input grew beyond budget');
  }
  const receipt=JSON.parse(files['receipt.json']),original=JSON.parse(files['original.json']);
  const relief=files['relief.bin'],logical=receipt.capability?.floatCount;
  if(receipt.schema!==1||receipt.capability?.kind!=='single-point-v3/parent-v1'
      ||!Number.isSafeInteger(logical)||logical<16||logical>2**24||relief.length!==logical*4+64
      ||receipt.bindingPaddingBytes!==64||relief.subarray(logical*4).some(n=>n!==0)
      ||Object.entries(CAPTURED_GPU_SHA).some(([name,hash])=>sha(files[name])!==hash)
      ||sha(original.code)!==receipt.codeSHA256?.original||receipt.count!==receipt.actualSurfacePositions+105
      ||receipt.actualSurfacePositions<1||receipt.actualSurfacePositions>65536
      ||files['leaves.bin'].length!==receipt.actualSurfacePositions*384||files['uniforms.bin'].length!==496
      ||original.outputBytes!==receipt.count*64||original.entryPoint!=='singlePointNumericMain'
      ||original.completion?.value!==0x73747031||original.completion?.strideWords!==16||original.completion?.offsetWords!==15
      ||original.groups?.[0]?.find(b=>b.binding===18)?.buffer!=='relief')throw Error('Captured input identity/ABI');
  const packet=new Float32Array(relief.buffer.slice(relief.byteOffset,relief.byteOffset+logical*4));
  assertSinglePointReliefPacket(packet);
  const context={window:{}};vm.createContext(context);
  for(const name of ['global-relief.js','wgsl-module-selector.js'])vm.runInContext(
    await readFile(new URL('../shaders/webgpu/'+name,import.meta.url),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector;
  const current=context.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
  const installed=installTerrainModule(original.code,current,selector.functionRange);
  const specialized=specializeSinglePointReliefSource(installed,selector.functionRange);
  let fused=fuseSinglePointTraceSample(specialized,selector.functionRange);
  if(rayMode==='captured'){
    const range=selector.functionRange(fused,original.entryPoint);
    const anchor=' let ro=pos+normal*20.0;let rd=-normal;';
    if(range.text.split(anchor).length!==2)throw Error('Captured ray entry boundary drift');
    const replacement=range.text.replace(anchor,` var ro=pos+normal*20.0;var rd=-normal;
 if(id.x<${receipt.actualSurfacePositions}u){let leaf=singlePointNumericLeaves[id.x].leaf;ro=leaf.ro;rd=leaf.rd;}`);
    fused=fused.slice(0,range.start)+replacement+fused.slice(range.end);
  }
  const baseline=selector.selectStageModuleSource(fused,original.entryPoint);
  const candidate=createPointHeightTextureSource(baseline,selector.functionRange);
  const descriptor=packet[15],pointOffset=packet[descriptor+2],width=packet[descriptor+11],height=packet[descriptor+15];
  if(![descriptor,pointOffset,width,height].every(Number.isSafeInteger)||width!==receipt.capability.pointWidth
      ||height!==receipt.capability.pointHeight||pointOffset<descriptor+40||pointOffset+width*height>logical)
    throw Error('Point texture payload descriptor');
  const texture={width,height,wordCount:width*height,paddingBytes:0,
    data:Uint8Array.from(relief.subarray(pointOffset*4,(pointOffset+width*height)*4))};
  if(textureMode==='zero')texture.data.fill(0);
  const comparisonGroups=structuredClone(original.groups);
  if(comparisonGroups[0].some(b=>b.binding===candidate.binding))throw Error('Fixture texture binding collision');
  comparisonGroups[0].push({binding:candidate.binding,texture:'reliefWords'});
  const fixture={...original,code:baseline,comparisonCode:candidate.source,comparisonGroups,
    textures:[{id:'reliefWords',path:'texture.bin',width:texture.width,height:texture.height,format:'r32float'}]};
  const reference={schema:1,count:receipt.count,capturedPositions:receipt.actualSurfacePositions,
    syntheticCases:105,textureMode,width:texture.width,height:texture.height,wordCount:texture.wordCount,
    paddingBytes:texture.paddingBytes,replacedLoads:candidate.replacedLoads,pointOffset,
    capturedSourceRevision:receipt.sourceRevision,currentTerrainSHA256:sha(current),baselineSHA256:sha(baseline),
    candidateSHA256:sha(candidate.source),sourcePacketSHA256:sha(relief),textureSHA256:sha(texture.data),
    logicalPacketSHA256:sha(relief.subarray(0,logical*4)),historicalCpuPacketSHA256:receipt.packetSHA256,
    inputSHA256:Object.fromEntries(Object.entries(files).map(([name,data])=>[name,sha(data)])),
    scope:'Exact same current specialized/fused terrain field on historical authentic positions plus geographic controls; not game frame/HDR/FPS/native parity',
    numericGate:'All3523*16 output words exact and finite float fields, completion preserved',
    costGate:{medianRatio:0.90,p95Ratio:1.05,samples:16,batch:8,warmup:4}};
  if(rayMode==='captured'){
    reference.rayMode='captured';reference.capturedRays=receipt.actualSurfacePositions;
    reference.scope='Current specialized/fused terrain roots on3418 captured leaf ro/rd plus105 geographic controls; one historical tile, not whole game/HDR/FPS/native parity';
  }
  files['texture.bin']=Buffer.from(texture.data);
  files['fixture.json']=Buffer.from(JSON.stringify(fixture));files['reference.json']=Buffer.from(JSON.stringify(reference,null,2));
  return {files,reference};
}

const median=values=>{const a=values.toSorted((x,y)=>x-y),n=a.length;return(a[(n-1)>>1]+a[n>>1])/2;};
const p95=values=>values.toSorted((a,b)=>a-b)[Math.ceil(values.length*.95)-1];
export function verifyTerrainWordTextureReport(report,reference){
  const {count}=reference;
  if(report.status!=='PASS'||!Array.isArray(report.errors)||report.errors.length||report.completionRecords!==count
      ||!Array.isArray(report.words)||!Array.isArray(report.comparisonWords)
      ||report.words.length!==count*16||report.comparisonWords.length!==count*16
      ||[...report.words,...report.comparisonWords].some(n=>!Number.isInteger(n)||n<0||n>0xffffffff))throw Error('Texture GPU output shape');
  const bits=new DataView(new ArrayBuffer(4)),float=n=>{bits.setUint32(0,n,true);return bits.getFloat32(0,true);};
  let differences=0,invalid=0,rootDifferences=0,firstDifference=null;
  for(let row=0;row<count;row++){
    if(report.words[row*16+7]!==report.comparisonWords[row*16+7])rootDifferences++;
    for(const words of [report.words,report.comparisonWords]){
      if(words[row*16+12]!==row||words[row*16+15]!==0x73747031)throw Error('Texture GPU completion');
      for(let i=0;i<12;i++)if(!Number.isFinite(float(words[row*16+i])))invalid++;
    }
    for(let i=0;i<16;i++)if(report.words[row*16+i]!==report.comparisonWords[row*16+i]){
      differences++;firstDifference??={row,column:i,original:report.words[row*16+i],candidate:report.comparisonWords[row*16+i]};}
  }
  const proof=report.textureProofs;
  if(!Array.isArray(proof)||proof.length!==1||proof[0].id!=='reliefWords'
      ||proof[0].width!==reference.width||proof[0].height!==reference.height
      ||proof[0].inputBytes!==reference.width*reference.height*4||proof[0].roundtripMismatches!==0)
    throw Error('Texture full-byte GPU roundtrip proof missing/failed');
  const t=report.timing;
  if(!t||t.samples!==16||t.batch!==8||t.warmup!==4||t.rawMsUnit!=='milliseconds per eight-dispatch batch'
      ||!Number.isFinite(t.timestampPeriodNs)||t.timestampPeriodNs<=0||!Array.isArray(t.rawMs)||t.rawMs.length!==2
      ||t.rawMs.some(a=>!Array.isArray(a)||a.length!==16||a.some(n=>!Number.isFinite(n)||n<=0))
      ||!Array.isArray(t.medianPerDispatchMs)||t.medianPerDispatchMs.length!==2
      ||!Array.isArray(t.order)||t.order.length!==16
      ||t.order.some((a,i)=>!Array.isArray(a)||a.length!==2||a[0]!==i%2||a[1]!==1-i%2))throw Error('Texture paired timing evidence');
  const medians=t.rawMs.map(a=>median(a)/8),tails=t.rawMs.map(a=>p95(a)/8);
  if(t.medianPerDispatchMs.some((n,i)=>!Number.isFinite(n)||Math.abs(n-medians[i])>1e-9))throw Error('Texture reported median mismatch');
  const numeric=differences===0&&invalid===0,ratio=medians[1]/medians[0],tailRatio=tails[1]/tails[0];
  const cost=ratio<=reference.costGate.medianRatio&&tailRatio<=reference.costGate.p95Ratio;
  const negativeControl=reference.textureMode!=='mirror';
  return {status:!negativeControl&&numeric&&cost?'PASS':'FAIL',numeric:numeric?'PASS':'FAIL',cost:cost?'PASS':'FAIL',
    differences,invalid,rootDifferences,firstDifference,mediansMs:medians,p95Ms:tails,ratio,p95Ratio:tailRatio,
    negativeControl,detected:negativeControl&&!numeric,
    scope:reference.scope};
}

async function main(){
  const [command,input,output,executor]=process.argv.slice(2);if(!input||!output||!['stage','run','verify'].includes(command))
    throw Error('Usage: stage|run <captured-input> <output-directory> [absolute-executor], or verify <captured-input> <report-path>');
  const textureMode=process.env.AIR_TEXTURE_CONTROL==='zero'?'zero':'mirror';
  const rayMode=process.env.AIR_TEXTURE_RAYS==='normal'?'normal':'captured';
  const fixture=await createTerrainWordTextureFixture(resolve(input),{textureMode,rayMode});
  if(command==='stage'||command==='run'){
    const dir=resolve(output);await mkdir(dir,{recursive:true});
    for(const [name,bytes]of Object.entries(fixture.files))await writeFile(join(dir,name),bytes);
    if(command==='stage'){console.log(JSON.stringify(fixture.reference,null,2));return;}
    const reportPath=await executeGpuBufferFixture(dir,executor,fixture.files);
    const report=await readExecutedGpuBufferFixture(dir,reportPath,fixture.files);
    const result=verifyTerrainWordTextureReport(report,fixture.reference);await writeFile(join(dir,'analysis.json'),JSON.stringify(result,null,2));
    console.log(JSON.stringify({reportPath,...result},null,2));if(result.status!=='PASS')process.exitCode=1;
  }else{const path=resolve(output);const report=await readExecutedGpuBufferFixture(resolve(join(path,'..')),path,fixture.files);
    const result=verifyTerrainWordTextureReport(report,fixture.reference);console.log(JSON.stringify(result,null,2));if(result.status!=='PASS')process.exitCode=1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(error=>{console.error(error.stack);process.exitCode=1;});
