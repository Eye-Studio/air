import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,lstatSync,readFileSync,readdirSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PNG} from 'pngjs';
import {zipSync,unzipSync,strToU8} from 'three/examples/jsm/libs/fflate.module.js';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';

const MAX=64*1024*1024,FORMAT='conforming-full-rhi-evidence-v1';
const sha=b=>createHash('sha256').update(b).digest('hex');
const require=(ok,message)=>{if(!ok)throw RangeError('Conforming full RHI evidence: '+message);};
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const flags=Object.freeze({performanceAccepted:false,ordinaryAccepted:false,fullFrameQualityAccepted:false,
  canonicalScalarAccepted:false,continuousAccepted:false,physicsAccepted:false,fpsAccepted:false,runtimeActivated:false});
const nameOK=n=>/^(?:owner\.json|stdout\.log|stderr\.log|probe\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:json|bin|wgsl|rgba|png|mjs|js))$/.test(n);
const mandatory=['owner.json','stdout.log','stderr.log',...['report.json','final-progress.json','fixture.json','input-settings.json',
  'prepared-status.json','conforming-seed-identity.json','conforming-encoded-source-mask.bin','global-relief.bin',
  'seeded-view-uniforms.bin','seeded-raster-frame.bin','seeded-actual-primary.wgsl','source-provenance.json',
  'source-tools__helpers__rhi-qa-cleanup.mjs','source-tools__rocket-rhi-frame-gpu.mjs',
  ...Array.from({length:6},(_,i)=>['seeded-cohort-'+i+'.rgba','seeded-cohort-'+i+'.png']).flat()].map(n=>'probe/'+n)];
const json=b=>JSON.parse(Buffer.from(b).toString('utf8'));
const xyz=v=>[v.x,v.y,v.z];
function stats(values){
  require(values.length>0&&values.every(x=>Number.isFinite(x)&&x>=0),'finite timing samples');
  const sorted=values.slice().sort((a,b)=>a-b),q=p=>sorted[Math.ceil(sorted.length*p)-1];
  return {samples:values.length,medianMs:q(.5),p95Ms:q(.95),minMs:sorted[0],maxMs:sorted.at(-1)};
}
function filesValid(files){
  require(files&&Object.keys(files).length<=128,'bounded raw catalog');let total=0;
  for(const [n,b]of Object.entries(files)){require(nameOK(n)&&b instanceof Uint8Array&&b.byteLength<=MAX,'safe bounded raw file '+n);
    total+=b.byteLength;require(total<=MAX,'aggregate raw byte cap');}
  mandatory.forEach(n=>require(Object.hasOwn(files,n),'required raw file '+n));
}

/** Pure offline verifier. No geometry restoration, field evaluation or GPU. */
export function verifyConformingFullRhiEvidence(files){
  filesValid(files);const read=n=>Buffer.from(files[n]),j=n=>json(files[n]);
  const owner=j('owner.json'),r=j('probe/report.json'),final=j('probe/final-progress.json'),fixture=j('probe/fixture.json'),
    settings=j('probe/input-settings.json'),identity=j('probe/conforming-seed-identity.json'),prepared=j('probe/prepared-status.json');
  require(owner.passed===true&&owner.code===0&&owner.signal===null&&owner.deadlineExpired===false&&owner.killError===null
    &&Number.isInteger(owner.pid)&&owner.pid>0&&Number.isFinite(owner.elapsedMs)&&owner.elapsedMs>0&&owner.elapsedMs<480000,'successful bounded terminal owner');
  require(read('stderr.log').length===0,'empty retained stderr');
  const stdout=read('stdout.log').toString('utf8');
  const acquired=[...stdout.matchAll(/\[WebGPU session\] acquire lease=(\d+) device=(\d+)/g)],
    released=[...stdout.matchAll(/\[WebGPU session\] release lease=(\d+) device=(\d+) cache=(\{[^\r\n]*\})/g)];
  require(acquired.length===1&&released.length===1&&acquired[0][1]===released[0][1]&&acquired[0][2]===released[0][2],'matching WebGPU lease release');
  const cache=JSON.parse(released[0][3]);require(cache.pending===0&&cache.activeBuilds===0&&cache.rejectedBuilds===0,'drained compilation cache');
  assert.deepEqual(r.errors,[]);assert.deepEqual(r.diagnostics,[]);assert.deepEqual(final.errors,[]);assert.deepEqual(final.diagnostics,[]);
  require(r.seededTerrain===true&&r.conformingTerrain===true&&r.performanceAccepted===false&&r.ordinaryAccepted===false,'explicit conforming QA-only route');
  require(prepared.core?.state==='ready'&&prepared.core.error===null&&prepared.reflection?.base==='ready'
    &&prepared.reflection.baseError===null&&prepared.gpuTiming?.available===true,'prepared core/reflection/timing');
  assert.deepEqual(r.sequence,[false,true,true,false,false,true]);require(r.cohorts?.length===6,'six ABBAAB cohorts');
  require(r.target?.width===512&&r.target.height===320&&r.target.displayWidth===1024&&r.target.displayHeight===640,'exact render/display dimensions');
  assert.deepEqual(r.conformingSeedIdentity,identity);assert.deepEqual(r.preparation.rhiSeedIdentity,identity);
  require(identity.status==='conforming-seed-identity-matched'&&identity.vertices===2398&&identity.triangles===4666
    &&identity.physicalFixtureFrameWords===128&&identity.gpuCertified===false&&identity.runtimeAdmitted===false
    &&identity.currentGenerationProven===false&&identity.seedConstructionSourceQueries===0,'saved CPU identity gate');
  require(identity.archiveSHA256==='b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5'
    &&identity.packetSHA256==='af4ac1fa0a4b1e079281edb9604ec38c427f7aabe0aadcd84480b8ed0a1f3b67','original source pins');
  assert.deepEqual(settings.view,identity.inputView);assert.deepEqual(fixture.origin,identity.renderOrigin);
  assert.deepEqual(xyz(settings.view.renderOrigin),identity.renderOrigin);
  require(settings.frame.fov===70&&fixture.realdata?.reliefVersion===4,'frozen FOV/source version');
  const v=settings.view,policy=createTerrainViewError({cameraPosition:xyz(v.camPos),forward:xyz(v.camForward),right:xyz(v.camRight),up:xyz(v.camUp),
    width:512,height:320,fov:70,pixels:.25,minimumMeters:.05,maximumMeters:1});require(policy.viewKey===identity.viewKey,'exact view policy');
  const packet=read('probe/global-relief.bin'),words=read('probe/seeded-view-uniforms.bin'),mask=read('probe/conforming-encoded-source-mask.bin');
  require(packet.length<=MAX&&packet.length%4===0&&packet.readFloatLE(0)===4&&sha(packet)===identity.packetSHA256,'exact uploaded source packet');
  require(words.length===496&&mask.length===496&&read('probe/seeded-raster-frame.bin').length===416,'124/104-word ABIs');
  for(let i=0;i<124;i++)require(Number.isFinite(words.readFloatLE(i*4)),'finite encoded uniform');
  const derived=Buffer.alloc(496);for(const [a,b]of [[4,7],[56,59],[59,60],[89,90]])words.copy(derived,a*4,a*4,b*4);
  require(derived.equals(mask)&&sha(mask)===identity.masked124FrameSHA256,'actual encoded source mask matches archive authority');
  const vec=at=>[0,1,2].map(k=>words.readFloatLE((at+k)*4));
  assert.deepEqual({cameraPosition:vec(4),bodyCenter:vec(56),bodyRadius:words.readFloatLE(89*4),cameraHeight:words.readFloatLE(59*4)},identity.preparationFrame);
  for(const [offset,name]of [[4,'camPos'],[72,'camForward'],[76,'camRight'],[80,'camUp']])for(let k=0;k<3;k++)
    require(words.readFloatLE((offset+k)*4)===Math.fround(xyz(v[name])[k]),'actual encoded camera/basis');
  require(words.readFloatLE(7*4)===70&&words.readFloatLE(10*4)===0&&words.readFloatLE(107*4)===0,'pinhole/centered FOV70 actual view');
  const d=packet.readFloatLE(15*4);require(Number.isInteger(d)&&d>=16&&(d+40)*4<=packet.length,'actor descriptor');
  const c=packet.readFloatLE((d+37)*4);require(Number.isInteger(c)&&c>d&&(c+40)*4<=packet.length,'camera descriptor');
  require(sha(Buffer.concat([packet.subarray((d+4)*4,(d+36)*4),packet.subarray((c+4)*4,(c+36)*4)]))===identity.pointFrameWordsSHA256,'point-frame identity');
  const restoration=identity.restoration;
  require(restoration?.fieldGeometrySHA256==='2bcaece02da9e830d217302f28b4004d1d3edb8e475f955702ae6902032de7b2'
    &&restoration.fullStreamSHA256==='445db2d496671accef69a532b551aa388bb9f7ca4041b78abc346579ecda14df'
    &&restoration.restorationSourceQueries===0&&restoration.currentGenerationProven===false,'restored geometry provenance');
  require(read('probe/seeded-actual-primary.wgsl').toString('utf8').includes('fn traceMain('),'captured actual primary source');
  require(Array.isArray(final.samples)&&final.samples.length===145&&final.cpu?.length===96&&final.counters?.length===96,'complete warm/measured GPU and measured host ledger');
  for(const sample of final.samples){require(Number.isFinite(sample.gpuFrameMs)&&sample.gpuFrameMs>0&&sample.gpuPassTruncated===false
      &&sample.gpuPassMs&&Object.keys(sample.gpuPassMs).length<=128&&Object.values(sample.gpuPassMs).every(x=>Number.isFinite(x)&&x>=0),'finite nontruncated GPU timings');}
  const cohorts=[],images=[],hashes={reference:new Set(),candidate:new Set()};
  for(let i=0;i<6;i++){
    const cohort=r.cohorts[i],enabled=r.sequence[i];require(cohort.index===i&&cohort.enabled===enabled&&cohort.gpu?.length===16
      &&cohort.cpu?.length===16&&cohort.counters?.length===16,'ABBAAB16 measured cohort');
    const warm=final.samples.slice(1+i*24,1+i*24+8),inclusive=final.samples.slice(1+i*24,1+(i+1)*24);
    assert.deepEqual(cohort.gpu,inclusive.slice(8),'measured GPU slice');assert.deepEqual(cohort.cpu,final.cpu.slice(i*16,(i+1)*16));
    assert.deepEqual(cohort.counters,final.counters.slice(i*16,(i+1)*16));
    for(const cpu of cohort.cpu)require(Number.isFinite(cpu.submitMs)&&cpu.submitMs>=0&&Number.isFinite(cpu.fencedMs)&&cpu.fencedMs>=cpu.submitMs,'host submit/fence scope');
    for(const counter of cohort.counters)require(counter.buffers===0&&counter.textures===0&&counter.writeTextureCalls===0
      &&counter.writeBufferCalls===(enabled?9:7)&&counter.writeBufferBytes===(enabled?7296:6656),'recurring allocation/upload counters');
    require(cohort.image?.name==='seeded-cohort-'+i,'image/cohort identity');
    const image=read('probe/'+cohort.image.name+'.rgba'),pngBytes=read('probe/'+cohort.image.name+'.png');
    require(image.length===1024*640*4&&pngBytes.length>=24&&pngBytes.readUInt32BE(16)===1024&&pngBytes.readUInt32BE(20)===640,'bounded final LDR dimensions');
    const png=PNG.sync.read(pngBytes);require(png.width===1024&&png.height===640&&png.data.equals(image)&&sha(image)===cohort.image.sha256,'PNG/raw/image hash equality');
    images.push(image);hashes[enabled?'candidate':'reference'].add(cohort.image.sha256);
    cohorts.push({index:i,candidate:enabled,gpu:stats(cohort.gpu.map(g=>g.gpuFrameMs)),warmGpu:stats(warm.map(g=>g.gpuFrameMs)),
      inclusiveGpu:stats(inclusive.map(g=>g.gpuFrameMs)),submit:stats(cohort.cpu.map(c=>c.submitMs)),fenced:stats(cohort.cpu.map(c=>c.fencedMs)),
      counters:cohort.counters[0],imageSHA256:cohort.image.sha256});
  }
  require(hashes.reference.size===1&&hashes.candidate.size===1,'frozen per-variant image repeatability');
  function role(enabled){const cs=r.cohorts.filter(c=>c.enabled===enabled),indices=cs.map(c=>c.index);
    return {gpu:stats(cs.flatMap(c=>c.gpu.map(g=>g.gpuFrameMs))),submit:stats(cs.flatMap(c=>c.cpu.map(c=>c.submitMs))),
      fenced:stats(cs.flatMap(c=>c.cpu.map(c=>c.fencedMs))),warmGpu:stats(indices.flatMap(i=>final.samples.slice(1+i*24,1+i*24+8).map(g=>g.gpuFrameMs))),
      inclusiveGpu:stats(indices.flatMap(i=>final.samples.slice(1+i*24,1+(i+1)*24).map(g=>g.gpuFrameMs)))};}
  const reference=role(false),candidate=role(true),ratios=Object.fromEntries(['gpu','submit','fenced','warmGpu','inclusiveGpu'].map(k=>
    [k,{median:candidate[k].medianMs/reference[k].medianMs,p95:candidate[k].p95Ms/reference[k].p95Ms}]));
  const pairs=[[0,1],[3,2],[4,5]].map(([a,b])=>({reference:a,candidate:b,
    gpuMedianRatio:cohorts[b].gpu.medianMs/cohorts[a].gpu.medianMs,gpuP95Ratio:cohorts[b].gpu.p95Ms/cohorts[a].gpu.p95Ms}));
  function difference(a,b){let sum=0,squared=0,max=0,changed=0,alphaChanged=0;const hist=new Uint32Array(256);
    for(let i=0;i<1024*640;i++){let any=false;for(let k=0;k<3;k++){const d=Math.abs(images[a][i*4+k]-images[b][i*4+k]);sum+=d;squared+=d*d;max=Math.max(max,d);hist[d]++;any ||= d!==0;}changed+=Number(any);alphaChanged+=Number(images[a][i*4+3]!==images[b][i*4+3]);}
    let accumulated=0,p99=0;for(let i=0;i<256;i++){accumulated+=hist[i];if(accumulated>=Math.ceil(1024*640*3*.99)){p99=i;break;}}
    return {reference:a,candidate:b,changedPixels:changed,changedPercent:changed/(1024*640)*100,alphaChanged,maxRGB255:max,p99RGB255:p99,
      maeRGB255:sum/(1024*640*3),rmseRGB255:Math.sqrt(squared/(1024*640*3)),normalizedMAE:sum/(1024*640*3*255)};}
  return freeze({status:'offline-full-rhi-evidence-verified',cohorts,reference,candidate,ratios,pairs,
    imageDiffs:[[0,1],[3,2],[4,5]].map(([a,b])=>difference(a,b)),imageHashes:{reference:[...hashes.reference],candidate:[...hashes.candidate]},
    measuredFramesPerRole:48,warmFramesPerRole:24,inclusiveGpuFramesPerRole:72,initialGpuFrameExcluded:1,
    quantiles:'nearest rank ceil(q*n)-1; not mean-of-medians or historical upper-middle convention',
    countersScope:'Host resource/upload operations, NOT pixel coverage or source-query counts',
    coverageCountsAvailable:false,coveredFallbackAttributionAvailable:false,hdrAvailable:false,rawTimestampTicksAvailable:false,
    cleanup:{ownerPassed:true,leaseReleased:true,pendingBuilds:cache.pending,activeBuilds:cache.activeBuilds,
      scope:'Successful owner and matching lease release; individual resource destruction counts not recorded'},
    ownedProcessElapsedMs:owner.elapsedMs,analysisGpuRuns:0,analysisSourceQueries:0,analysisRestoreRuns:0,analysisPreparationRuns:0,
    ...flags,scope:'One frozen full-RHI paired fixture. Final RGBA8 LDR statistics only; no invented image tolerance or performance acceptance'});
}

// Classic ZIP only. Preflight the old bundled unzipSync's allocation sizes;
// that version has no filter API. Never extract members to host paths.
function boundedUnzip(bytes){
  require(bytes instanceof Uint8Array&&bytes.byteLength>=22&&bytes.byteLength<=MAX,'compressed archive cap');
  const b=Buffer.from(bytes);let end=b.length-22;
  while(end>=0&&b.length-end<=65558&&b.readUInt32LE(end)!==0x06054b50)end--;
  require(end>=0&&b.length-end<=65558&&end+22+b.readUInt16LE(end+20)===b.length,'ZIP end record');
  const count=b.readUInt16LE(end+10),start=b.readUInt32LE(end+16);require(count>0&&count<=130
    &&b.readUInt16LE(end+4)===0&&b.readUInt16LE(end+6)===0&&b.readUInt16LE(end+8)===count
    &&start+b.readUInt32LE(end+12)===end,'bounded single-disk classic ZIP');
  let at=start,total=0;const seen=new Map(),ranges=[];
  for(let i=0;i<count;i++){
    require(at+46<=end&&b.readUInt32LE(at)===0x02014b50,'central header');
    const flags=b.readUInt16LE(at+8),method=b.readUInt16LE(at+10),compressed=b.readUInt32LE(at+20),expanded=b.readUInt32LE(at+24),
      n=b.readUInt16LE(at+28),extra=b.readUInt16LE(at+30),comment=b.readUInt16LE(at+32),local=b.readUInt32LE(at+42);
    require((flags&~0x808)===0&&(method===0||method===8)&&compressed<=MAX&&expanded<=MAX&&b.readUInt16LE(at+34)===0,'bounded unencrypted ZIP member');
    require(n>0&&n<=256&&at+46+n+extra+comment<=end,'bounded member name');
    const nameBytes=b.subarray(at+46,at+46+n),name=nameBytes.toString('utf8');
    require(nameOK(name)||name==='manifest.json'||name==='replay.json','safe archive member');require(!seen.has(name),'unique archive member');
    total+=expanded;require(total<=MAX,'expanded archive cap');seen.set(name,expanded);
    require(local+30<=start&&b.readUInt32LE(local)===0x04034b50&&b.readUInt16LE(local+6)===flags
      &&b.readUInt16LE(local+8)===method&&b.readUInt16LE(local+26)===n,'matching local header');
    const body=local+30+n+b.readUInt16LE(local+28);require(body+compressed<=start
      &&b.subarray(local+30,local+30+n).equals(nameBytes),'matching local body/name');
    if(!(flags&8))require(b.readUInt32LE(local+18)===compressed&&b.readUInt32LE(local+22)===expanded,'matching local sizes');
    ranges.push([local,body+compressed]);at+=46+n+extra+comment;
  }
  require(at===end,'exact central directory');ranges.sort((a,b)=>a[0]-b[0]);for(let i=1;i<ranges.length;i++)require(ranges[i-1][1]<=ranges[i][0],'nonoverlapping members');
  const files=unzipSync(bytes);require(Object.keys(files).length===count,'exact inflated catalog');
  for(const [name,size]of seen)require(files[name]?.length===size,'inflated member size');return files;
}

export function readConformingFullRhiEvidence(bytes){
  const files=boundedUnzip(bytes),manifest=json(files['manifest.json']);require(manifest.format===FORMAT&&manifest.maxUncompressedBytes===MAX,'manifest schema');
  const names=Object.keys(files).filter(n=>n!=='manifest.json');require(Object.keys(manifest.files).length===names.length,'exact hash catalog');
  for(const n of names)require(manifest.files[n]?.bytes===files[n].length&&manifest.files[n].sha256===sha(files[n]),'per-file hash '+n);
  assert.deepEqual(manifest.qualification,flags);
  const raw=Object.fromEntries(names.filter(n=>n!=='replay.json').map(n=>[n,Buffer.from(files[n])]));filesValid(raw);
  const replay=json(files['replay.json']);require(replay.status==='offline-full-rhi-evidence-verified'
    &&Object.keys(flags).every(k=>replay[k]===false),'replay scope');
  assert.deepEqual(replay,verifyConformingFullRhiEvidence(raw),'Archived replay must match independently recomputed raw evidence');
  return {files:raw,manifest,replay};
}

export function packConformingFullRhiEvidence(directory,output){
  require(typeof directory==='string'&&typeof output==='string'&&!existsSync(output)&&statSync(dirname(resolve(output))).isDirectory(),'explicit NEW archive path');
  const names=['owner.json','stdout.log','stderr.log',...readdirSync(join(directory,'probe')).sort().map(n=>'probe/'+n)],files={};
  require(names.length<=128,'source file count cap');let total=0;
  for(const name of names){const path=join(directory,name),s=lstatSync(path);require(nameOK(name)&&s.isFile()&&!s.isSymbolicLink()&&s.size<=MAX,'regular bounded raw file');
    total+=s.size;require(total<=MAX,'aggregate cap before read');files[name]=readFileSync(path);}
  const replay=verifyConformingFullRhiEvidence(files);files['replay.json']=strToU8(JSON.stringify(replay,null,2));
  const manifest={format:FORMAT,maxUncompressedBytes:MAX,qualification:flags,
    files:Object.fromEntries(Object.entries(files).map(([n,b])=>[n,{bytes:b.length,sha256:sha(b)}]))};
  files['manifest.json']=strToU8(JSON.stringify(manifest,null,2));require(Object.values(files).reduce((s,b)=>s+b.length,0)<=MAX,'final expanded cap');
  const bytes=zipSync(files,{level:9,mtime:new Date('2026-11-16T00:00:00Z')});readConformingFullRhiEvidence(bytes);
  writeFileSync(output,bytes,{flag:'wx'});return {sha256:sha(bytes),bytes:bytes.length,files:Object.keys(files).length,replay};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const result=packConformingFullRhiEvidence(process.argv[2],process.argv[3]);
  console.log(JSON.stringify({sha256:result.sha256,bytes:result.bytes,files:result.files,reference:result.replay.reference,
    candidate:result.replay.candidate,imageDiffs:result.replay.imageDiffs,performanceAccepted:false,ordinaryAccepted:false}));
}
