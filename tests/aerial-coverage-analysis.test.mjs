import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeAerialCoverageRuntime as analyze} from '../tools/analyze-aerial-coverage-runtime.mjs';
const revision='a'.repeat(40),image={width:1577,height:1119,data:new Uint8Array(1577*1119*4)};
const clocks=Array.from({length:30},()=> '2026/10/31 12:00:00, P0, 1800 MHz, 7000 MHz, 90 W, 80 %').join('\n');
function fixture(){return {revision,runs:['off1','on','off2'].map((mode,i)=>({mode,image,clocks,
  report:{frames:240,snapshot:{gpuCapability:{available:true},gpuPassTruncated:false,fgSkipCount:0,throttledCount:0,backgroundSkipCount:0,uploadBusyCount:0,
    gpuFrame:{count:120,median:10,p95:11},gpuPasses:Object.fromEntries(['pro-trace','direct-tiled-light-transport','pro-atmosphere','pro-output'].map(id=>[id,{count:120,median:0,p95:1}]))}},
  state:{sourceRevision:revision,url:'https://localhost:4173/ground/?qa=planet-shadows&geoLat=23&geoLon=0.062&geoHeight=1000&geoPitch=60&geoSun=1',settings:{pixelScale:'2',upscaler:true},logs:[],
    host:{current:{current:'full'},core:{state:'ready'},reflections:{base:'ready',atmosphereReady:true},errors:[],generatedFrames:0,realFrames:240,
      aerial:{selection:i===1?{requested:true,active:false,coverage:{fraction:0,testedCorners:81}}:null,automatic:{requested:false}},
      events:[{event:'created',owner:1},{event:'packet-prepare',owner:1,version:3,fine:100,point:200},{event:'packet-commit',owner:1,source:{current:'full'}}]}}}))};}
test('actual OFF/ON/OFF exclusion has complete canonical metrics and preserves zero rounded stage timestamps',()=>{
  const result=analyze(fixture());assert.equal(result.status,'PASS');assert.deepEqual(result.gpuMedianMs,[10,10,10]);
});
test('predeclared median and P95 bounds compare ON against BOTH baselines',()=>{
  let f=fixture();f.runs[1].report.snapshot.gpuFrame.median=10.21;assert.equal(analyze(f).status,'FAILcost');
  f=fixture();f.runs[1].report.snapshot.gpuFrame.p95=11.56;assert.equal(analyze(f).status,'FAILcost');
  f=fixture();f.runs[2].report.snapshot.gpuFrame.median=9;assert.equal(analyze(f).status,'FAILcost');
});
test('rejects missing samples, dispatch, source/profile/data/settings errors and fake coverage rejection',()=>{
  for(const poison of [
    f=>f.runs[1].report.frames=239,f=>f.runs[1].report.snapshot.gpuFrame.count=119,
    f=>f.runs[1].report.snapshot.gpuPasses['aerial-field-produce']={},f=>f.runs[1].report.snapshot.uploadBusyCount=1,
    f=>f.runs[1].state.host.aerial.selection.active=true,f=>f.runs[1].state.host.aerial.selection.coverage.fraction=.75,
    f=>f.runs[1].state.host.current.error='bad',f=>f.runs[1].state.url=f.runs[1].state.url.replace('60','-90'),
    f=>f.runs[1].state.host.events[1].point=300,f=>f.runs[1].state.settings.pixelScale='3',
    f=>f.runs[1].clocks=clocks.split('\n').slice(1).join('\n'),f=>f.runs[1].state.host.generatedFrames=1,
    f=>delete f.runs[1].state.host.realFrames,f=>delete f.runs[1].state.host.events[1].fine,
    f=>f.runs[1].state.host.events[2].owner=2,f=>f.runs[1].state.host.events[2].source.current='wrong',
    f=>f.runs.forEach(r=>delete r.state.settings),f=>f.runs[1].state.url=f.runs[1].state.url.replace('geoLat=23','geoLat=30'),
  ]){const f=fixture();poison(f);assert.throws(()=>analyze(f));}
});
test('display RGB difference fails even with equal performance',()=>{
  const f=fixture(),data=image.data.slice();data[(310*1577)*4]=1;f.runs[1].image={...image,data};assert.equal(analyze(f).status,'FAILimage');
});
