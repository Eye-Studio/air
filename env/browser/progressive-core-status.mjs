export function attachProgressiveCoreStatus({rhi,signal,document:doc=document,language='en',compact=false}) {
  if(signal.aborted)return ()=>{};
  const label=doc.createElement('div'); label.setAttribute('role','status');
  label.style.cssText='position:fixed;left:12px;top:132px;max-width:520px;padding:8px;background:#281c10ee;color:#ffe1b1;z-index:49;font:12px monospace';
  const update=()=>{
    if(signal.aborted)return;
    const core=rhi.getCoreCompilationStatus();
    label.hidden=compact && core.state==='ready';
    if(compact) {
      const ru=language.startsWith('ru');
      label.textContent=core.state==='error'
        ? `${ru?'\u041e\u0448\u0438\u0431\u043a\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043a\u0438 \u043e\u0441\u0432\u0435\u0449\u0435\u043d\u0438\u044f':'Lighting preparation failed'}: ${core.error}`
        :ru?'\u041f\u0440\u0435\u0434\u043f\u0440\u043e\u0441\u043c\u043e\u0442\u0440: \u043e\u0441\u0432\u0435\u0449\u0435\u043d\u0438\u0435 \u0435\u0449\u0451 \u0437\u0430\u0433\u0440\u0443\u0436\u0430\u0435\u0442\u0441\u044f.':'Preview: lighting is still loading.';
      return;
    }
    label.textContent=core.state==='ready'?'Canonical core ready; optional reflection preparation is separate'
      :core.state==='error'?`PREVIEW FAILED: ${core.error}; not final rendering`
      :`PREVIEW: GBuffer geometry only; canonical core ${core.state}; not final rendering`;
  };
  update();doc.body.append(label);
  signal.addEventListener('abort',()=>label.remove(),{once:true});
  return update;
}
