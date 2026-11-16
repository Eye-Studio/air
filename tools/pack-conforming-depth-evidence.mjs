import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,lstatSync,readFileSync,readdirSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {zipSync,unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzeConformingTerrainDepth} from './analyze-conforming-terrain-depth.mjs';

const MAX=64*1024*1024,FORMAT='conforming-depth-evidence-v1';
const sha=b=>createHash('sha256').update(b).digest('hex');
const require=(ok,message)=>{if(!ok)throw RangeError('Conforming depth evidence: '+message);};
const json=b=>JSON.parse(Buffer.from(b).toString('utf8'));
const flags=Object.freeze({coverageAccepted:false,qualityAccepted:false,physicalMissProven:false,continuousAccepted:false,
  ordinaryAccepted:false,performanceAccepted:false,runtimeActivated:false});
const rawName=n=>/^(?:owner\.json|stdout\.log|stderr\.log|analysis\.json|probe\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:json|bin|wgsl|mjs|js))$/.test(n);
const mandatory=['owner.json','stdout.log','stderr.log','analysis.json',...['report.json','final-progress.json','progress.json',
  'prepared-status.json','conforming-seed-identity.json','fixture.json','input-settings.json','global-relief.bin',
  'conforming-encoded-source-mask.bin','seeded-view-uniforms.bin','seeded-raster-frame.bin','seeded-actual-primary.wgsl',
  'source-provenance.json','source-tools__rocket-rhi-frame-gpu.mjs','source-tools__helpers__rhi-qa-cleanup.mjs',
  'primary-canonical-layout.json','primary-candidate-layout.json','seed-texture-layout.json',
  ...['canonical','candidate'].flatMap(role=>[0,1,2].map(i=>'primary-'+role+'-hit'+i+'.bin')),
  'seed-hit.bin','seed-albedo.bin','seed-material.bin'].map(n=>'probe/'+n)];
function validFiles(files){
  require(files&&Object.keys(files).length<=128,'bounded file catalog');let total=0;
  for(const [name,b]of Object.entries(files)){
    require(rawName(name)&&b instanceof Uint8Array&&b.byteLength<=MAX,'safe bounded raw file '+name);
    total+=b.byteLength;require(total<=MAX,'aggregate raw byte cap');
  }
  for(const name of mandatory)require(Object.hasOwn(files,name),'required raw file '+name);
}

/** Offline replay only: no restore, geometry/source evaluation, acquisition or GPU. */
export function verifyConformingDepthEvidence(files){
  validFiles(files);const j=n=>json(files[n]),read=n=>Buffer.from(files[n]);
  const owner=j('owner.json'),report=j('probe/report.json'),final=j('probe/final-progress.json'),
    prepared=j('probe/prepared-status.json'),progress=j('probe/progress.json');
  require(owner.passed===true&&owner.code===0&&owner.signal===null&&owner.deadlineExpired===false&&owner.killError===null
    &&Number.isInteger(owner.pid)&&owner.pid>0&&Number.isFinite(owner.elapsedMs)&&owner.elapsedMs>0&&owner.elapsedMs<480000,'successful terminal owner');
  require(read('stderr.log').length===0,'empty stderr');
  const stdout=read('stdout.log').toString('utf8'),acquire=[...stdout.matchAll(/\[WebGPU session\] acquire lease=(\d+) device=(\d+)/g)],
    release=[...stdout.matchAll(/\[WebGPU session\] release lease=(\d+) device=(\d+) cache=(\{[^\r\n]*\})/g)];
  require(acquire.length===1&&release.length===1&&acquire[0][1]===release[0][1]&&acquire[0][2]===release[0][2],'matching lease release');
  const cache=JSON.parse(release[0][3]);require(cache.pending===0&&cache.activeBuilds===0&&cache.rejectedBuilds===0,'drained compilation cache');
  for(const r of [report,final,progress]){assert.deepEqual(r.errors,[]);assert.deepEqual(r.diagnostics,[]);}
  require(prepared.core?.state==='ready'&&prepared.core.error===null&&prepared.reflection?.base==='ready'
    &&prepared.reflection.baseError===null&&prepared.gpuTiming?.available===true,'ready core/reflection diagnostics');
  for(const key of ['performanceAccepted','ordinaryAccepted','coverageAccepted','qualityAccepted'])require(report[key]===false,'diagnostic scope '+key);
  assert.deepEqual(report.target,{width:512,height:320,displayWidth:1024,displayHeight:640});
  require(final.samples?.length===2&&final.cpu?.length===0&&final.counters?.length===0,'exact two-draw diagnostic ledger, not cohorts');
  for(const s of final.samples)require(Number.isFinite(s.gpuFrameMs)&&s.gpuFrameMs>0&&s.gpuPassTruncated===false
    &&s.gpuPassMs&&Object.values(s.gpuPassMs).every(x=>Number.isFinite(x)&&x>=0),'finite nontruncated diagnostic timestamps');
  assert.deepEqual(final.assets,report.assets);
  const identity=j('probe/conforming-seed-identity.json');assert.deepEqual(report.preparation.rhiSeedIdentity,identity);
  require(identity.packetSHA256==='af4ac1fa0a4b1e079281edb9604ec38c427f7aabe0aadcd84480b8ed0a1f3b67'
    &&identity.archiveSHA256==='b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5','pinned archived field source');
  require(identity.physicalFixtureFrameWords===128&&identity.vertices===2398&&identity.triangles===4666
    &&identity.gpuCertified===false&&identity.runtimeAdmitted===false&&identity.currentGenerationProven===false
    &&identity.seedConstructionSourceQueries===0&&identity.seedConstructionSolves===0&&identity.seedConstructionPreparationRuns===0,'reference-only seed identity');
  const restoration=identity.restoration;
  require(restoration?.fieldGeometrySHA256==='2bcaece02da9e830d217302f28b4004d1d3edb8e475f955702ae6902032de7b2'
    &&restoration.fullStreamSHA256==='445db2d496671accef69a532b551aa388bb9f7ca4041b78abc346579ecda14df'
    &&restoration.restorationSourceQueries===0&&restoration.currentGenerationProven===false,'pinned restored geometry evidence');
  require(sha(read('probe/seeded-actual-primary.wgsl'))==='e0e6b70d2c86fd7358011af67d8743b38e2026dc0e21cf4d918af30cef726a32','captured canonical primary source pin');
  require(read('probe/seeded-raster-frame.bin').length===416,'104-word raster frame ABI');
  for(let at=0;at<416;at+=4)require(Number.isFinite(read('probe/seeded-raster-frame.bin').readFloatLE(at)),'finite raster frame');
  const provenance=j('probe/source-provenance.json');require(Array.isArray(provenance.files)&&provenance.files.length>0,'retained module provenance');
  for(const p of provenance.files)require(typeof p.relativePath==='string'&&/^[a-f0-9]{64}$/.test(p.sha256),'source provenance hash schema');
  const probe=Object.fromEntries(Object.entries(files).filter(([n])=>n.startsWith('probe/')).map(([n,b])=>[n.slice(6),Buffer.from(b)]));
  const analysis=analyzeConformingTerrainDepth({report,files:probe});
  assert.deepEqual(j('analysis.json'),analysis,'Saved summary must match raw analyzer replay');
  return {status:'offline-conforming-depth-evidence-verified',analysis,
    cleanup:{ownerPassed:true,leaseReleased:true,pendingBuilds:cache.pending,activeBuilds:cache.activeBuilds,
      scope:'Terminal owner and matching session release; individual texture destruction counts not recorded'},
    ownedProcessElapsedMs:owner.elapsedMs,analysisGpuRuns:0,analysisAcquisitions:0,analysisRestoreRuns:0,analysisSourceQueries:0,
    ...flags,scope:'Frozen two-draw diagnostic fixture. CPU seed predicate replay, sentinel and depth/normal differences; no new acceptance gate or physical-miss inference'};
}

// Preflight classic ZIP central/local headers before unzipSync can allocate.
// Members stay in memory; no archive path is extracted to the filesystem.
function unpack(bytes){
  require(bytes instanceof Uint8Array&&bytes.length>=22&&bytes.length<=MAX,'compressed archive cap');const b=Buffer.from(bytes);
  let end=b.length-22;while(end>=0&&b.length-end<=65558&&b.readUInt32LE(end)!==0x06054b50)end--;
  require(end>=0&&b.length-end<=65558&&end+22+b.readUInt16LE(end+20)===b.length,'ZIP end record');
  const count=b.readUInt16LE(end+10),start=b.readUInt32LE(end+16);
  require(count>0&&count<=130&&b.readUInt16LE(end+4)===0&&b.readUInt16LE(end+6)===0&&b.readUInt16LE(end+8)===count
    &&start+b.readUInt32LE(end+12)===end,'bounded single-disk ZIP');
  let at=start,total=0;const seen=new Map(),ranges=[];
  for(let i=0;i<count;i++){
    require(at+46<=end&&b.readUInt32LE(at)===0x02014b50,'central header');
    const flags=b.readUInt16LE(at+8),method=b.readUInt16LE(at+10),compressed=b.readUInt32LE(at+20),expanded=b.readUInt32LE(at+24),
      n=b.readUInt16LE(at+28),extra=b.readUInt16LE(at+30),comment=b.readUInt16LE(at+32),local=b.readUInt32LE(at+42);
    require((flags&~0x808)===0&&(method===0||method===8)&&compressed<=MAX&&expanded<=MAX&&b.readUInt16LE(at+34)===0,'bounded ZIP member');
    require(n>0&&n<=256&&at+46+n+extra+comment<=end,'bounded member name');
    const nameBytes=b.subarray(at+46,at+46+n),name=nameBytes.toString('utf8');
    require(rawName(name)||name==='manifest.json'||name==='replay.json','safe archive name');require(!seen.has(name),'unique archive member');
    total+=expanded;require(total<=MAX,'expanded archive cap');seen.set(name,expanded);
    require(local+30<=start&&b.readUInt32LE(local)===0x04034b50&&b.readUInt16LE(local+6)===flags
      &&b.readUInt16LE(local+8)===method&&b.readUInt16LE(local+26)===n,'matching local header');
    const body=local+30+n+b.readUInt16LE(local+28);require(body+compressed<=start&&b.subarray(local+30,local+30+n).equals(nameBytes),'matching local body/name');
    if(!(flags&8))require(b.readUInt32LE(local+18)===compressed&&b.readUInt32LE(local+22)===expanded,'matching local sizes');
    ranges.push([local,body+compressed]);at+=46+n+extra+comment;
  }
  require(at===end,'exact central directory');ranges.sort((a,b)=>a[0]-b[0]);for(let i=1;i<ranges.length;i++)require(ranges[i-1][1]<=ranges[i][0],'nonoverlapping members');
  const files=unzipSync(bytes);require(Object.keys(files).length===count,'exact inflated catalog');
  for(const [name,size]of seen)require(files[name]?.length===size,'inflated size');return files;
}

export function readConformingDepthEvidence(bytes){
  const all=unpack(bytes),manifest=json(all['manifest.json']);
  require(manifest.format===FORMAT&&manifest.maxUncompressedBytes===MAX,'manifest schema');assert.deepEqual(manifest.qualification,flags);
  const names=Object.keys(all).filter(n=>n!=='manifest.json');require(Object.keys(manifest.files).length===names.length,'exact hash catalog');
  for(const n of names)require(manifest.files[n]?.bytes===all[n].length&&manifest.files[n].sha256===sha(all[n]),'per-file hash '+n);
  const files=Object.fromEntries(names.filter(n=>n!=='replay.json').map(n=>[n,Buffer.from(all[n])])),replay=json(all['replay.json']);
  assert.deepEqual(replay,verifyConformingDepthEvidence(files),'Archived replay must match recomputed raw evidence');return {files,manifest,replay};
}

export function packConformingDepthEvidence(directory,output,analysisPath){
  require(typeof directory==='string'&&typeof output==='string'&&typeof analysisPath==='string'
    &&!existsSync(output)&&statSync(dirname(resolve(output))).isDirectory(),'explicit NEW archive path and saved analysis');
  require(lstatSync(join(directory,'probe')).isDirectory()&&!lstatSync(join(directory,'probe')).isSymbolicLink(),'regular probe directory');
  const names=['owner.json','stdout.log','stderr.log',...readdirSync(join(directory,'probe')).sort().map(n=>'probe/'+n)],files={};
  require(names.length+1<=128,'file count cap');let total=0;
  for(const [name,path]of [...names.map(n=>[n,join(directory,n)]),['analysis.json',analysisPath]]){
    const s=lstatSync(path);require(rawName(name)&&s.isFile()&&!s.isSymbolicLink()&&s.size<=MAX,'regular bounded input '+name);
    total+=s.size;require(total<=MAX,'aggregate cap before read');files[name]=readFileSync(path);
  }
  const replay=verifyConformingDepthEvidence(files);files['replay.json']=Buffer.from(JSON.stringify(replay,null,2));
  const manifest={format:FORMAT,maxUncompressedBytes:MAX,qualification:flags,
    files:Object.fromEntries(Object.entries(files).map(([n,b])=>[n,{bytes:b.length,sha256:sha(b)}]))};
  files['manifest.json']=Buffer.from(JSON.stringify(manifest,null,2));require(Object.values(files).reduce((s,b)=>s+b.length,0)<=MAX,'final expanded cap');
  const bytes=zipSync(files,{level:9,mtime:new Date('2026-11-16T00:00:00Z')});readConformingDepthEvidence(bytes);
  writeFileSync(output,bytes,{flag:'wx'});return {sha256:sha(bytes),bytes:bytes.length,files:Object.keys(files).length,replay};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const result=packConformingDepthEvidence(process.argv[2],process.argv[3],process.argv[4]);
  console.log(JSON.stringify({sha256:result.sha256,bytes:result.bytes,files:result.files,status:result.replay.status,
    covered:result.replay.analysis.total.seedCovered,uncovered:result.replay.analysis.total.seedUncovered,...flags}));
}
