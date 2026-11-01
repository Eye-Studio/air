import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const scope={window:{},performance};vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js',import.meta.url),'utf8'),scope);
const present=scope.window.EnginePresenter.presentFrame;
const view=()=>({camPos:{x:0,y:0,z:0}});
function fixture(){const calls=[];const rhi={beginFrame(){calls.push('begin');},setScene(){calls.push('upload');},drawView(v){calls.push(v);},endFrame(){calls.push('submit');}};
 const packet={render:{baseFrame:{},scene:{},views:[view(),view()],skipSceneRender:false}};return{rhi,packet,calls};}
test('blocked mesh admission happens before encoder, upload, draw or correspondence changes',()=>{
 const g=fixture();let received;
 g.rhi.prepareSceneViews=(views,options)=>{received={views,options};return false;};
 const result=present(g.rhi,g.packet,{enableStereo:true});assert.equal(result.submitted,false);assert.equal(result.reason,'scene-data-not-ready');
 assert.equal(received.views,g.packet.render.views);assert.equal(received.options.skipSceneRender,false);assert.deepEqual(g.calls,[]);
 for(const v of g.packet.render.views)assert.equal(v.viewId,undefined);
 assert.equal(g.packet.render.baseFrame.rasterCharacterPending,undefined);
});
test('compare and stereo preflight the exact complete list before any frame work',()=>{
 for(const stereo of [false,true]){
  const g=fixture(),compare=[{view:view(),side:'left'},{view:view(),side:'right'}];let prepared;
  g.rhi.prepareSceneViews=views=>{assert.deepEqual(g.calls,[]);prepared=views.slice();return true;};
  present(g.rhi,g.packet,{enableStereo:stereo,graphicsCompare:{state:{enabled:!stereo},makeViews:()=>compare,apply:frame=>frame}});
  assert.deepEqual(Array.from(prepared),stereo?g.packet.render.views:compare.map(item=>item.view));
  assert.equal(g.calls[0],'begin');assert.equal(g.calls.at(-1),'submit');assert.equal(g.calls.length,5);
 }
});
test('ordinary RHI without admission method retains the same submission path',()=>{
 const g=fixture();assert.equal(present(g.rhi,g.packet),null);assert.deepEqual(g.calls,['begin','upload',g.packet.render.views[0],'submit']);
});

test('actual app deferred-frame path discards rigid staging and resets motion/ray correspondence without committing',()=>{
 const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
 const marker='if (presentTiming?.submitted === false) {',start=app.indexOf(marker);assert.ok(start>=0);
 let end=start+marker.length,depth=1;while(depth&&end<app.length){if(app[end]==='{')depth++;if(app[end]==='}')depth--;end++;}assert.equal(depth,0);
 const calls=[],context={presentTiming:{submitted:false},framePacket:{render:{rigidDraw:{discard(){calls.push('discard');}}}},
  forceResetAccumulation:false,sphereMotionValid:true,postPrevCamera:{},lastRayCamState:{},lastRayFrameTimeMs:12,lastRayFramePresentMs:12,
  lastPresentTimeMs:12,displayedFps:100,smoothedRayFps:100,pathSampleCount:128,motionHistory:{resetAll(){calls.push('reset');}}};
 vm.runInNewContext('(function(){'+app.slice(start,end)+';this.committed=true;}).call(this);',context);
 assert.deepEqual(calls,['discard','reset']);assert.equal(context.committed,undefined);assert.equal(context.forceResetAccumulation,true);assert.equal(context.sphereMotionValid,false);
 for(const key of ['postPrevCamera','lastRayCamState'])assert.equal(context[key],null);
 for(const key of ['lastRayFrameTimeMs','lastRayFramePresentMs','lastPresentTimeMs','displayedFps','smoothedRayFps','pathSampleCount'])assert.equal(context[key],0);
});
