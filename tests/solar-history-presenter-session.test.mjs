import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createSolarHistorySession} from '../engine/render/solar-history-session.mjs';
const window={};vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js',import.meta.url),'utf8'),{window,performance:{now:()=>0}});
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function fixture(){
 const events=[],owner={isSourceCurrent:()=>true},rhi={
  getCoreCompilationStatus:()=>({state:'ready'}),getReliefSourceStatus:()=>({current:'single-point-v3'}),
  createAtmosphereSolarHistoryPass:async options=>{events.push(['prepare',options]);return owner;},
  releaseAtmosphereSolarHistoryPass:async value=>{assert.equal(value,owner);events.push(['retire']);},
  beginFrame(){events.push(['begin']);},setScene(){},drawView(view,options){events.push(['view',options]);},
  drawRigidSurfaces(){events.push(['rigid']);},finishView(){events.push(['finish']);},endFrame(){events.push(['end']);}};
 const session=createSolarHistorySession({rhi});
 const packet={render:{baseFrame:{renderWidth:200,renderHeight:100},scene:{},views:[{width:200,height:100,resolutionWidth:200,resolutionHeight:100}],
  rigidDraw:{createForView:()=>[{}]}}};
 return{events,rhi,session,packet,present(options={}){window.EnginePresenter.presentFrame(rhi,packet,{renderWidth:200,renderHeight:100,solarHistory:session,...options});}};
}
test('ordinary presenter continues canonical while preparing then supplies history before late rigid output',async()=>{
 const f=fixture();f.present();assert.deepEqual(f.events.map(e=>e[0]),['begin','view','rigid','finish','end']);
 assert.equal(f.events[1][1].atmosphereSolarHistory,undefined);await flush();assert.equal(f.session.status().ready,true);
 f.events.length=0;f.present();const request=f.events.find(e=>e[0]==='view')[1].atmosphereSolarHistory;
 assert.ok(request);assert.deepEqual(f.events.map(e=>e[0]),['begin','view','rigid','finish','end']);
 await f.session.close();assert.equal(f.events.at(-1)[0],'retire');
});
test('cloud and path-solver transitions remove history without blocking ordinary presentation',async()=>{
 for(const override of [{cloudLayer:{enabled:true}},{renderSolverMode:1}]){
  const f=fixture();f.present();await flush();Object.assign(f.packet.render.baseFrame,override);f.events.length=0;
  f.present();assert.equal(f.events.find(e=>e[0]==='view')[1].atmosphereSolarHistory,undefined);
  assert.equal(f.events.at(-1)[0],'end');await flush();assert.equal(f.session.status().ready,false);await f.session.close();
 }
});
test('oversized render target stays canonical instead of failing session dimension validation',async()=>{
 const f=fixture();Object.assign(f.packet.render.views[0],{width:5000,resolutionWidth:5000});
 assert.doesNotThrow(()=>f.present({renderWidth:5000}));await flush();
 assert.equal(f.session.status().ready,false);assert.equal(f.events.some(e=>e[0]==='prepare'),false);
 await f.session.close();
});
test('generated frames preserve prepared history and do not retire or recompile it',async()=>{
 const f=fixture();f.present();await flush();f.events.length=0;
 f.packet.render.skipSceneRender=true;
 for(let i=0;i<3;i++){f.present();await flush();}
 assert.deepEqual(f.events.map(e=>e[0]),['begin','end','begin','end','begin','end']);
 assert.equal(f.session.status().ready,true);
 f.packet.render.skipSceneRender=false;f.events.length=0;f.present();await flush();
 assert.ok(f.events.find(e=>e[0]==='view')[1].atmosphereSolarHistory);
 assert.equal(f.events.some(e=>e[0]==='prepare'||e[0]==='retire'),false);
 await f.session.close();
});
test('resize during generated frames is applied before the next real view uses history',async()=>{
 const f=fixture();f.present();await flush();f.events.length=0;f.packet.render.skipSceneRender=true;
 Object.assign(f.packet.render.views[0],{width:220,resolutionWidth:220});
 f.present({renderWidth:220});await flush();assert.equal(f.events.some(e=>e[0]==='retire'),false);
 f.packet.render.skipSceneRender=false;f.events.length=0;f.present({renderWidth:220});
 assert.equal(f.events.find(e=>e[0]==='view')[1].atmosphereSolarHistory,undefined);
 await flush();const prepared=f.events.find(e=>e[0]==='prepare');assert.equal(prepared[1].width,220);
 assert.ok(f.events.findIndex(e=>e[0]==='retire')<f.events.findIndex(e=>e[0]==='prepare'));
 await f.session.close();
});
test('presenter keeps moving Sun canonical and prepares only after exact stable real frames',async()=>{
 const f=fixture();
 for(let i=0;i<24;i++){
  f.packet.render.baseFrame.sunDir={x:i*.000001,y:1,z:0};f.present();await flush();
 }
 assert.equal(f.events.some(e=>e[0]==='prepare'),false);
 f.packet.render.baseFrame.sunDir={x:0,y:1,z:0};
 for(let i=0;i<12;i++){f.present();await flush();}
 assert.equal(f.events.filter(e=>e[0]==='prepare').length,1);
 f.events.length=0;f.present();assert.ok(f.events.find(e=>e[0]==='view')[1].atmosphereSolarHistory);
 f.packet.render.baseFrame.sunDir={x:.01,y:1,z:0};f.events.length=0;f.present();
 assert.equal(f.events.find(e=>e[0]==='view')[1].atmosphereSolarHistory,undefined);
 await flush();await f.session.close();
});
