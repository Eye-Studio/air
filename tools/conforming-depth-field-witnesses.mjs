import assert from 'node:assert/strict';
import {readFileSync,existsSync,writeFileSync,statSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {analyzeConformingTerrainDepthDirectory} from './analyze-conforming-terrain-depth.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';

export function selectDepthWitnessPixels(a,b,width,height){
  assert.equal(a.length,width*height);assert.equal(b.length,a.length);
  assert.ok([...a,...b].every(Number.isFinite));
  const shared=[],transitions=[];
  for(let i=0;i<a.length;i++){
    if(a[i]>=0&&b[i]>=0)shared.push({i,delta:Math.abs(a[i]-b[i])});
    else if(a[i]<0&&b[i]>=0)transitions.push(i);
  }
  shared.sort((x,y)=>y.delta-x.delta||x.i-y.i);
  return [...shared.slice(0,4).map(x=>({index:x.i,reason:'largest-shared-depth-delta'})),
    ...transitions.slice(0,4).map(i=>({index:i,reason:'first-canonical-negative-transition'}))];
}

/** F64 mathematical ray from recorded F32 words, NOT WGSL rounding equivalence. */
export function depthWitnessRay(words,x,y,width,height){
  assert.equal(words.length,124);assert.equal(words[10],0);assert.equal(words[107],0);
  assert.equal(words[2],0,'Mono eye offset required');
  const uv=[(x+.5-width/2)/height,-(y+.5-height/2)/height],scale=Math.tan(words[7]*Math.PI/360);
  const d=[0,1,2].map(k=>words[72+k]+uv[0]*scale*words[76+k]+uv[1]*scale*words[80+k]);
  const length=Math.hypot(...d);assert.ok(length>0&&Number.isFinite(length));return d.map(v=>v/length);
}

export async function runDepthFieldWitnesses(directory,output){
  assert.ok(output&&!existsSync(output)&&statSync(dirname(resolve(output))).isDirectory(),'New output required before source queries');
  const analysis=await analyzeConformingTerrainDepthDirectory(directory),hash=b=>createHash('sha256').update(b).digest('hex');
  const load=name=>{const b=readFileSync(join(directory,name));assert.equal(hash(b),analysis.fileSHA256[name]);return b;};
  const wordBytes=load('seeded-view-uniforms.bin'),packetBytes=load('global-relief.bin');
  const words=Float32Array.from({length:124},(_,i)=>wordBytes.readFloatLE(i*4));
  const packet=Float32Array.from({length:packetBytes.length/4},(_,i)=>packetBytes.readFloatLE(i*4));
  const bytes=['canonical','candidate'].map(role=>load('primary-'+role+'-hit0.bin'));
  const depths=bytes.map(b=>Float32Array.from({length:analysis.width*analysis.height},(_,i)=>b.readFloatLE(i*16+12)));
  const selected=selectDepthWitnessPixels(...depths,analysis.width,analysis.height);
  const frame=analysis.identity.preparationFrame,surface=createPackedReliefSurface(packet);
  const historicalQueries=analysis.identity.restoration.historicalLedger.totalSourceCalls;
  assert.equal(historicalQueries,213599,'Pinned historical query ledger');
  const camera=Array.from(words.slice(4,7)),records=[];let sourceQueries=0;
  for(const {index,reason}of selected){
    const x=index%analysis.width,y=Math.floor(index/analysis.width),ray=depthWitnessRay(words,x,y,analysis.width,analysis.height),roles={};
    for(const [role,values]of [['canonical',depths[0]],['candidate',depths[1]]]){
      const t=values[index];if(t<0){roles[role]={distance:t,status:'negative-sentinel'};continue;}
      const samples=[];
      for(const offset of [-1,0,1]){
        assert.ok(sourceQueries<48,'Fixed witness source-query cap');sourceQueries++;
        const position=camera.map((v,k)=>v+(t+offset)*ray[k]);
        samples.push({offset,position,...surface.samplePosition(position,frame)});
      }
      roles[role]={distance:t,samples};
    }
    records.push({index,x,y,reason,ray,roles});
  }
  const report={status:'finite-f64-field-witnesses-only',packetSHA256:analysis.identity.packetSHA256,
    masked124FrameSHA256:analysis.identity.masked124FrameSHA256,sourceQueries,maxSourceQueries:48,
    historicalPreparationQueries:historicalQueries,totalIncludingWitnesses:historicalQueries+sourceQueries,
    records,rayArithmetic:'F64 mathematical pinhole ray from recorded F32 basis; not WGSL-equivalence proof',
    solverRuns:0,meshPreparationRuns:0,censusRuns:0,gpuRuns:0,firstRootAccepted:false,qualityAccepted:false,runtimeAdmitted:false};
  writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const r=await runDepthFieldWitnesses(process.argv[2],process.argv[3]);
  console.log(JSON.stringify({sourceQueries:r.sourceQueries,records:r.records.length,firstRootAccepted:false}));
}
