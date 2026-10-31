export function attachProgressiveCoreStatus({rhi,signal,document:doc=document}) {
  if(signal.aborted)return ()=>{};
  const label=doc.createElement('div'); label.setAttribute('role','status');
  label.style.cssText='position:fixed;left:12px;top:132px;max-width:520px;padding:8px;background:#281c10ee;color:#ffe1b1;z-index:49;font:12px monospace';
  const update=()=>{
    if(signal.aborted)return;
    const core=rhi.getCoreCompilationStatus();
    label.textContent=core.state==='ready'?'Canonical core ready; optional reflection preparation is separate'
      :core.state==='error'?`PREVIEW FAILED: ${core.error}; not final rendering`
      :`PREVIEW: GBuffer geometry only; canonical core ${core.state}; not final rendering`;
  };
  update();doc.body.append(label);
  signal.addEventListener('abort',()=>label.remove(),{once:true});
  return update;
}
