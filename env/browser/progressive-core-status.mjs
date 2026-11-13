export function formatReliefPreparation(status, nowMs, language='en') {
  if (!status) return null;
  const ru = typeof language === 'string' && language.startsWith('ru');
  const rows = Array.isArray(status.preparation) ? status.preparation : [];
  const row = rows.find(item => item.state === 'preparing') || rows.find(item => item.state === 'queued');
  const id = value => typeof value === 'string' ? value.replace(/[\r\n\t]/g, ' ').slice(0, 80) : '?';
  if (status.state === 'error') {
    const failed = rows.find(item => item.state === 'error');
    return `${ru?'\u041e\u0448\u0438\u0431\u043a\u0430 \u043f\u043e\u0434\u0433\u043e\u0442\u043e\u0432\u043a\u0438 \u0448\u0435\u0439\u0434\u0435\u0440\u0430':'Shader preparation failed'}: ${id(failed?.id || status.requested)}`;
  }
  if (row) {
    const started = row.state === 'preparing' ? row.startedAt : row.queuedAt;
    const elapsed = Number.isFinite(started) && Number.isFinite(nowMs)
      ? ` (${(Math.max(0, nowMs - started) / 1000).toFixed(1)} ${ru?'\u0441':'s'})` : '';
    const phase = row.state === 'preparing'
      ? (ru?'\u041f\u043e\u0434\u0433\u043e\u0442\u043e\u0432\u043a\u0430 \u0448\u0435\u0439\u0434\u0435\u0440\u0430':'Preparing shader')
      : (ru?'\u0428\u0435\u0439\u0434\u0435\u0440 \u0432 \u043e\u0447\u0435\u0440\u0435\u0434\u0438':'Shader queued');
    return `${phase}: ${id(row.id)}${elapsed}`;
  }
  if (status.requested && status.current !== status.requested && status.state !== 'ready') {
    const phase = status.state === 'prepared'
      ? (ru?'\u0420\u0435\u043b\u044c\u0435\u0444 \u0433\u043e\u0442\u043e\u0432 \u043a \u043f\u0440\u0438\u043c\u0435\u043d\u0435\u043d\u0438\u044e':'Terrain ready for publication')
      : (ru?'\u041e\u0436\u0438\u0434\u0430\u043d\u0438\u0435 \u0448\u0435\u0439\u0434\u0435\u0440\u043e\u0432 \u0440\u0435\u043b\u044c\u0435\u0444\u0430':'Waiting for terrain shaders');
    return `${phase}: ${id(status.requested)}`;
  }
  return null;
}

export function attachProgressiveCoreStatus({rhi,signal,document:doc=document,language='en',compact=false,clock=()=>performance.now()}) {
  if(signal.aborted)return ()=>{};
  const label=doc.createElement('div'); label.setAttribute('role','status');
  label.style.cssText='position:fixed;left:12px;top:132px;max-width:520px;padding:8px;background:#281c10ee;color:#ffe1b1;z-index:49;font:12px monospace';
  let sourceStatus=null,lastSourceRead=-Infinity;
  const update=()=>{
    if(signal.aborted)return;
    const core=rhi.getCoreCompilationStatus();
    const now=clock();
    if(now-lastSourceRead>=200) { sourceStatus=rhi.getReliefSourceStatus?.(); lastSourceRead=now; }
    const sourceText=formatReliefPreparation(sourceStatus,now,language);
    label.hidden=compact && core.state==='ready' && !sourceText;
    if(core.state==='ready' && sourceText) { label.textContent=sourceText; return; }
    if(compact) {
      const ru=language.startsWith('ru');
      label.textContent=core.state==='error'
        ? `${ru?'\u041e\u0448\u0438\u0431\u043a\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043a\u0438 \u043e\u0441\u0432\u0435\u0449\u0435\u043d\u0438\u044f':'Lighting preparation failed'}: ${core.error}`
        :ru?'\u041f\u0440\u0435\u0434\u043f\u0440\u043e\u0441\u043c\u043e\u0442\u0440: \u043e\u0441\u0432\u0435\u0449\u0435\u043d\u0438\u0435 \u0435\u0449\u0451 \u0437\u0430\u0433\u0440\u0443\u0436\u0430\u0435\u0442\u0441\u044f.':'Preview: lighting is still loading.';
      if(sourceText)label.textContent+=' \u00b7 '+sourceText;
      return;
    }
    label.textContent=core.state==='ready'?'Canonical core ready; optional reflection preparation is separate'
      :core.state==='error'?`PREVIEW FAILED: ${core.error}; not final rendering`
      :`PREVIEW: GBuffer geometry only; canonical core ${core.state}; not final rendering`;
    if(sourceText)label.textContent+=' \u00b7 '+sourceText;
  };
  update();doc.body.append(label);
  signal.addEventListener('abort',()=>label.remove(),{once:true});
  return update;
}
