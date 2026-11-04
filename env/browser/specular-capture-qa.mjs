import { specularCaptureBlob } from '../../rhi/specular-capture-file.mjs';

export function specularCaptureEnabled(location) {
  const p = new URLSearchParams(location.search);
  return ['localhost','127.0.0.1','[::1]'].includes(location.hostname)
    && p.getAll('framePerf').length === 1 && p.get('framePerf') === '1'
    && p.getAll('specularCapture').length === 1 && p.get('specularCapture') === '1';
}

export function attachSpecularCaptureQA({ location, signal, rhi, document: doc = document }) {
  if (signal.aborted || !specularCaptureEnabled(location)) return null;
  const panel=doc.createElement('fieldset'), legend=doc.createElement('legend');
  legend.textContent='Full Specular capture (not FPS)';
  panel.id='specularCaptureQA';
  panel.style.cssText='position:fixed;right:12px;bottom:70px;z-index:100;width:min(420px,calc(100vw - 24px));max-height:240px;overflow:auto;background:#16222aee;color:#fff;font:12px monospace';
  const button=doc.createElement('button'), save=doc.createElement('a'), status=doc.createElement('pre');
  const budget=doc.createElement('input'), budgetLabel=doc.createElement('label');budget.type='checkbox';
  budgetLabel.append(budget,' Allow up to 1 GiB transient capture (default 512 MiB)');
  button.textContent='Capture next full Specular frame'; save.textContent='Save full capture'; save.hidden=true;
  status.id='specularCaptureStatus'; status.textContent='Wait until Specular pipelines are ready. One capture, max 512 MiB; normal rendering is not a timing sample.';
  status.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';
  panel.append(legend,budgetLabel,button,save,status);doc.body.append(panel);
  let closed=false, objectURL=null;
  button.addEventListener('click',async()=>{
    if(closed||button.disabled)return;button.disabled=true;save.hidden=true;status.textContent='Waiting for exact mono pass and GPU readback...';
    if(objectURL){URL.revokeObjectURL(objectURL);objectURL=null;}
    try {
      const capture=await rhi.requestSpecularCapture({maxBytes:(budget.checked?1024:512)*1024*1024});if(closed)return;
      const blob=specularCaptureBlob(capture);objectURL=URL.createObjectURL(blob);
      save.href=objectURL;save.download=`ground-specular-frame-${capture.frame.serial}.airspc`;save.hidden=false;
      status.textContent=JSON.stringify({status:'CAPTURED',frame:capture.frame,bank:capture.manifest.bank,
        stages:capture.manifest.stages.map(s=>s.id),inputs:capture.inputs.length,outputs:capture.output.length,
        tiles:capture.transport.plan.tiles.length,fileBytes:blob.size,
        note:'Not replay-validated or a performance measurement'},null,2);
    } catch(error){if(!closed)status.textContent='CAPTURE FAILED: '+error.message;}
    finally{if(!closed)button.disabled=false;}
  },{signal});
  signal.addEventListener('abort',()=>{closed=true;if(objectURL)URL.revokeObjectURL(objectURL);panel.remove();},{once:true});
  return { panel };
}
