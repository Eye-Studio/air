import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const window={};vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js',import.meta.url),'utf8'),{window,performance:{now:()=>0}});
function setup(stereo=false){
 const order=[],rhi={beginFrame(){order.push('begin');},setScene(){},drawView(v){order.push(`view:${v.viewId}`);},drawRigidSurfaces(draws,viewport){order.push(`rigid:${draws[0].id}:${viewport.width}`);},finishView(){order.push('finish');},endFrame(){order.push('end');}};
 const packet={render:{baseFrame:{renderWidth:200,renderHeight:100},scene:{},views:stereo?[{viewId:'left',width:100,height:100},{viewId:'right',x:100,width:100,height:100}]:[{}],
  rigidDraw:{createForView(view){return[{id:view.viewId}];}}}};
 return{rhi,packet,order};
}
test('ordinary mono rigid layer composes after world and before optics finish',()=>{
 const f=setup();window.EnginePresenter.presentFrame(f.rhi,f.packet,{renderWidth:200,renderHeight:100});
 assert.deepEqual(f.order,['begin','view:mono','rigid:mono:200','finish','end']);
});
test('each stereo eye receives its own rigid draws before its finish',()=>{
 const f=setup(true);window.EnginePresenter.presentFrame(f.rhi,f.packet,{enableStereo:true});
 assert.deepEqual(f.order,['begin','view:left','rigid:left:100','finish','view:right','rigid:right:100','finish','end']);
});
test('frame-generation skips do not invoke rigid geometry or motion capture',()=>{
 const f=setup();f.packet.render.skipSceneRender=true;f.packet.render.rigidDraw.createForView=()=>{throw Error('must not run');};
 window.EnginePresenter.presentFrame(f.rhi,f.packet);assert.deepEqual(f.order,['begin','end']);
});
test('bounded plume composes once per eye after opaque geometry and before optics',()=>{
 const f=setup(true);
 f.packet.render.rigidDraw.plumeForView=view=>({id:view.viewId});
 f.rhi.drawRocketPlume=(draw,viewport)=>f.order.push(`plume:${draw.id}:${viewport.width}`);
 window.EnginePresenter.presentFrame(f.rhi,f.packet,{enableStereo:true});
 assert.deepEqual(f.order,['begin','view:left','rigid:left:100','plume:left:100','finish',
  'view:right','rigid:right:100','plume:right:100','finish','end']);
});

test('primary layer prepares before each view and remains separate from late rigid geometry',()=>{
 for(const stereo of [false,true]){
  const f=setup(stereo),calls=[];
  f.packet.render.primaryDraw={createForView(view){f.order.push(`primary:${view.viewId}`);return[{id:view.viewId,material:{roughness:1}}];}};
  f.rhi.drawView=(view,options)=>{calls.push(options.primarySurfaces[0].id);f.order.push(`view:${view.viewId}`);};
  window.EnginePresenter.presentFrame(f.rhi,f.packet,{enableStereo:stereo,renderWidth:200,renderHeight:100});
  assert.deepEqual(calls,stereo?['left','right']:['mono']);
  for(const id of calls)assert.ok(f.order.indexOf(`primary:${id}`)<f.order.indexOf(`view:${id}`));
 }
});

test('generated frames never prepare primary geometry and malformed layers abort',()=>{
 const f=setup();f.packet.render.skipSceneRender=true;
 f.packet.render.primaryDraw={createForView(){assert.fail('Generated frame has no primary geometry');}};
 window.EnginePresenter.presentFrame(f.rhi,f.packet);
 f.packet.render.skipSceneRender=false;f.packet.render.primaryDraw={createForView(){return null;}};
 assert.throws(()=>window.EnginePresenter.presentFrame(f.rhi,f.packet),/Primary draw list/);
});
