import {installFrameTargetTap} from './frame-target-tap.mjs';

/** Explicit QA control, using the game's normal teardown/start APIs. The normal
 * scene menu deliberately removes QA flags, so it is not used to select Earth. */
export function getPointFusionFrameTap(host,device,onStatus){
  const tap=installFrameTargetTap(host).current(device);
  if(tap){host.document.getElementById('pointFusionReenter')?.remove();return tap;}
  const panel=host.document.getElementById('signalCaptureStatus')?.parentElement;
  if(!panel)throw Error('QA panel missing');
  const button=host.document.getElementById('pointFusionReenter')??host.document.createElement('button');
  button.id='pointFusionReenter';button.textContent='Re-enter same QA scene (attach frame hook)';
  button.onclick=async()=>{
    button.disabled=true;
    try{
      const url=new URL(host.location.href);
      if(url.hash!=='#point-fusion-all'||url.searchParams.get('qa')!=='planet-shadows')throw Error('Fixed Earth QA route required');
      const back=host.document.getElementById('backToMenuBtn');
      if(!back||!host.EngineSceneMenu?.whenIdle||!host.EngineBrowserSceneHost?.start)throw Error('Scene lifecycle unavailable');
      onStatus({reentering:true,scope:'whole-frame',note:'Existing scene teardown, same document/device provider; no page reload'});
      back.click();await host.EngineSceneMenu.whenIdle();
      // The RHI intentionally captures its factory dependencies at module load.
      // Rebind the two unchanged local entry scripts after teardown so the new
      // target tap participates in the next scene, without reloading the app.
      for(const path of ['/tests/point-fusion-webgpu.js','/tests/point-fusion-rhi.js']){
        await new Promise((resolve,reject)=>{
          const script=host.document.createElement('script');script.src=path+'?revision='+Date.now();
          script.onload=()=>{script.remove();resolve();};
          script.onerror=()=>{script.remove();reject(Error('QA RHI rebind failed: '+path));};
          host.document.head.append(script);
        });
      }
      url.searchParams.set('scene','earth');host.history.replaceState(null,'',url.href);
      await host.EngineBrowserSceneHost.start();
      onStatus({reentered:true,note:'Prepare point fusion again to compile all active query stages'});
    }catch(error){onStatus({pass:false,error:String(error.stack)});}
    finally{button.disabled=false;}
  };
  panel.prepend(button);return null;
}
