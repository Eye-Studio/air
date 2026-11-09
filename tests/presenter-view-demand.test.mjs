import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const identity=()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
function fixture(){
  const window={};vm.runInNewContext(source('env/browser/presenter.js'),{window,performance:{now:()=>0}});
  const order=[],states=[],demands=[],notifications=[],counts=new Map();
  const frame={enableSun:1,enableReflections:1,enableAtmosphere:1,renderSolverMode:1,
    reflectionBlurMethod:2,frameAlpha:.1,fov:80,exposure:2,aperture:.02,focusDist:3};
  const packet={render:{baseFrame:frame,scene:{fullWorld:true},views:[{viewId:'mono',visible:true,width:100,height:100}],
    characterDraw:{
      createForView(view,active){
        order.push('resolve:'+view.viewId);counts.set(view.viewId,(counts.get(view.viewId)??0)+1);
        assert.equal(active,frame);if(view.resolveError)throw view.resolveError;
        if(view.nullDraw)return null;
        const state=view.noState?null:{viewId:view.viewId,rasterVisible:view.visible};states.push(state);
        return {state,viewport:{x:view.x??0,y:0,width:100,height:100},lighting:{sunIntensity:12,rawDirectSun:12},shadow:view.shadow};
      },
      notePresentedView(state){order.push('presented:'+state.viewId);notifications.push(['presented',state]);},
      noteCulledView(state){order.push('culled:'+state.viewId);notifications.push(['culled',state]);},
    },
    rigidDraw:{createForView(view){return [{mesh:{id:view.viewId}}];}},
  }};
  const rhi={beginFrame(){order.push('begin');},setScene(scene){assert.equal(scene,packet.render.scene);order.push('scene');},
    drawView(view){
      order.push('world:'+view.viewId);demands.push({id:view.viewId,actor:frame.rasterCharacterPending,rigid:frame.rasterRigidPending});
      assert.equal(frame.enableReflections,1);assert.equal(frame.renderSolverMode,1);assert.equal(frame.reflectionBlurMethod,2);
      // These are the canonical drawView mutations relevant to early resolution.
      frame.frameAlpha=1;frame.resetMotionBlur=true;
    },
    drawCharacter(state,viewport,lighting){order.push('actor:'+state.viewId);assert.ok(states.includes(state));
      assert.equal(lighting.rawDirectSun,frame.enableSun?12:0);assert.equal(lighting.exposure,2);},
    drawRigidSurfaces(draws){order.push('rigid:'+draws[0].mesh.id);},
    finishView(){order.push('finish');},endFrame(){order.push('end');},abortFrame(){order.push('abort');}};
  return {window,packet,frame,rhi,order,states,demands,notifications,counts,
    run:options=>window.EnginePresenter.presentFrame(rhi,packet,{measureCpu:true,...options})};
}

test('visible/culled/re-entry resolves once BEFORE world and updates only per-view actor demand',()=>{
  const f=fixture();
  Object.defineProperty(f.frame,'proCharacterOutput',{get(){throw Error('Must not inspect a pre-dispatch output record');}});
  for(const visible of [true,false,true]){
    f.packet.render.views[0].visible=visible;
    const start=f.order.length,result=f.run();
    assert.deepEqual(f.order.slice(start),visible
      ?['begin','scene','resolve:mono','world:mono','actor:mono','presented:mono','rigid:mono','finish','end']
      :['begin','scene','resolve:mono','world:mono','culled:mono','rigid:mono','finish','end']);
    assert.equal(result.character.rasterViews,Number(visible));assert.equal(result.character.culledViews,Number(!visible));
  }
  assert.deepEqual(f.demands.map(d=>d.actor),[true,false,true]);assert.ok(f.demands.every(d=>d.rigid));
  assert.equal(f.counts.get('mono'),3);assert.deepEqual(f.notifications.map(n=>n[0]),['presented','culled','presented']);
});

test('stereo eyes alternate culled/visible demand without leaking the preceding eye flag',()=>{
  for(const visibility of [[false,true],[true,false]]){
    const f=fixture();f.packet.render.views=visibility.map((visible,i)=>({visible,width:100,height:100,x:i*100}));
    f.run({enableStereo:true});
    assert.deepEqual(f.demands.map(d=>d.actor),visibility);
    assert.deepEqual(Array.from(f.counts.values()),[1,1]);assert.equal(f.frame.characterMappedUploadAllowed,false);
    assert.deepEqual(f.notifications.map(n=>n[0]),visibility.map(v=>v?'presented':'culled'));
    for(let i=0;i<2;i++)assert.ok(f.order.indexOf('resolve:stereo:'+i)<f.order.indexOf('world:stereo:'+i));
  }
});

test('Compare applies side settings BEFORE cached resolution; opposite demands and sunlight do not leak',()=>{
  for(const leftVisible of [true,false]){
    const f=fixture();f.packet.render.views=[{}];
    const compare={state:{enabled:true},makeViews:()=>[
      {view:{visible:leftVisible},side:'left',frameSide:'left'},
      {view:{visible:!leftVisible},side:'right',frameSide:'right'}],
      apply:(base,side)=>({...base,enableSun:side==='left'?0:1})};
    f.run({graphicsCompare:compare});
    assert.deepEqual(f.demands.map(d=>d.actor),[leftVisible,!leftVisible]);
    assert.deepEqual(Array.from(f.counts.keys()),['compare:left','compare:right']);
    assert.deepEqual(Array.from(f.counts.values()),[1,1]);assert.equal(f.frame.characterMappedUploadAllowed,false);
  }
});

test('offscreen projected-shadow-only draw remains pending; Sun-off and threshold-zero shadows permit culling',()=>{
  for(const shadow of [{opacity:.5},[{opacity:0},{opacity:.2}]]){
    const f=fixture();Object.assign(f.packet.render.views[0],{visible:false,shadow});f.run();
    assert.equal(f.demands[0].actor,true);assert.equal(f.notifications[0][0],'presented');
    assert.ok(f.order.includes('actor:mono'));
  }
  for(const shadow of [{opacity:.001},[{opacity:0},{opacity:-1}],null]){
    const f=fixture();Object.assign(f.packet.render.views[0],{visible:false,shadow});f.run();
    assert.equal(f.demands[0].actor,false);assert.equal(f.notifications[0][0],'culled');
  }
  const f=fixture();f.frame.enableSun=0;Object.assign(f.packet.render.views[0],{visible:false,shadow:{opacity:.5}});
  f.run();assert.equal(f.demands[0].actor,false);assert.equal(f.notifications[0][0],'culled');
});

test('unknown visibility fails open, absent results are not fake culls, static fallback remains supported',()=>{
  const unknown=fixture();delete unknown.packet.render.views[0].visible;unknown.run();assert.equal(unknown.demands[0].actor,true);
  for(const patch of [{nullDraw:true},{noState:true}]){
    const f=fixture();Object.assign(f.packet.render.views[0],patch);f.run();
    assert.equal(f.demands[0].actor,false);assert.equal(f.notifications.length,0);assert.equal(f.counts.get('mono'),1);
  }
  const f=fixture();const draw=f.packet.render.characterDraw;delete draw.createForView;
  draw.state={viewId:'mono',rasterVisible:false};draw.lighting={rawDirectSun:12};
  f.run();assert.equal(f.demands[0].actor,false);assert.equal(f.notifications[0][1],draw.state);
});

test('generated/no-scene/ray-character frames never resolve or advance raster correspondence',()=>{
  for(const change of [f=>{f.packet.render.skipSceneRender=true;},f=>{f.packet.render.scene=null;},
    f=>{f.packet.render.characterInRayScene=true;}]){
    const f=fixture();change(f);f.run();assert.equal(f.counts.size,0);assert.equal(f.notifications.length,0);
  }
  const f=fixture();delete f.rhi.drawCharacter;f.run();assert.equal(f.counts.size,0);assert.equal(f.demands[0].actor,false);
});

test('production motion history commits culled/re-entry changes only after accepted frame',()=>{
  const f=fixture();let visible=true;f.window.EngineVisibility={boundsVisible:()=>visible};
  vm.runInNewContext(source('engine/game/motion-history.js'),{window:f.window});
  const model=identity(),positions=new Float32Array(9);
  const motion=f.window.EngineMotionHistory.createCharacterViewMotion({getModelMatrix:()=>model,
    getPositions:()=>positions,getPrevPositions:()=>positions,getNormals:()=>positions,getUvs:()=>new Float32Array(6),
    getIndexCount:()=>3,getBounds:()=>({min:[0,0,0],max:[1,1,1]}),buildViewProj:out=>out.set(identity())});
  const seen=[];
  f.packet.render.characterDraw={createForView:view=>{
    const state=motion.createViewDrawState(view);seen.push(state);f.states.push(state);
    return {state,viewport:state.viewport,lighting:{rawDirectSun:12}};},
    notePresentedView:state=>motion.notePresentedView(state),noteCulledView:state=>motion.noteCulledView(state)};
  f.run();assert.equal(motion.getViewMotion('mono'),undefined);motion.commitPresentedViews();
  visible=false;f.run();assert.equal(motion.getViewMotion('mono').valid,true);motion.commitPresentedViews();
  assert.equal(motion.getViewMotion('mono'),undefined);
  visible=true;f.run();assert.equal(seen.at(-1).motionValid,false);motion.commitPresentedViews();
  f.run();assert.equal(seen.at(-1).motionValid,true);motion.commitPresentedViews();
  assert.equal(seen.length,4);assert.deepEqual(f.demands.map(d=>d.actor),[true,false,true,true]);
});

test('resolution/world/actor/notification/rigid/finish/submit failures abort once, preserve errors and do not reuse cache',()=>{
  for(const stage of ['resolve','drawView','drawCharacter','notePresentedView','noteCulledView','drawRigidSurfaces','finishView','endFrame']){
    const f=fixture(),error=Error(stage);
    if(stage==='resolve')f.packet.render.views[0].resolveError=error;
    else if(stage.startsWith('note')){
      f.packet.render.characterDraw[stage]=()=>{throw error;};
      if(stage==='noteCulledView')f.packet.render.views[0].visible=false;
    }else f.rhi[stage]=()=>{throw error;};
    assert.throws(()=>f.run(),e=>e===error);assert.equal(f.order.filter(x=>x==='abort').length,1);
    assert.equal(f.counts.get('mono'),1);
    if(stage==='resolve')assert.ok(!f.order.includes('world:mono'));
    if(stage==='drawView')assert.equal(f.notifications.length,0);
  }
  const f=fixture(),original=f.rhi.drawView;f.rhi.drawView=()=>{throw Error('world failure');};
  assert.throws(()=>f.run(),/world failure/);f.rhi.drawView=original;f.packet.render.views[0].visible=false;
  f.run();assert.equal(f.counts.get('mono'),2);assert.equal(f.demands.at(-1).actor,false);
});

test('abort failure is aggregated with original error and second-eye failure preserves first-eye ordering',()=>{
  const f=fixture(),error=Error('resolve'),cleanup=Error('abort');
  f.packet.render.views[0].resolveError=error;f.rhi.abortFrame=()=>{throw cleanup;};
  assert.throws(()=>f.run(),e=>e.name==='AggregateError'&&e.errors[0]===error&&e.errors[1]===cleanup);
  const stereo=fixture();stereo.packet.render.views=[{viewId:'left',visible:true},{viewId:'right',resolveError:error}];
  assert.throws(()=>stereo.run({enableStereo:true}),e=>e===error);
  assert.deepEqual(stereo.notifications.map(n=>n[0]),['presented']);
  assert.ok(stereo.order.indexOf('finish')<stereo.order.indexOf('resolve:right'));
  assert.equal(stereo.order.at(-1),'abort');assert.ok(!stereo.order.includes('world:right'));assert.ok(!stereo.order.includes('end'));
});
