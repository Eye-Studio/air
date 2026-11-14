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

export function formatReflectionPreparation(status, language='en') {
  if (!status) return null;
  const ru = language.startsWith('ru');
  const names = ru
    ? ['\u041e\u0442\u0440\u0430\u0436\u0435\u043d\u0438\u044f', '\u0413\u043b\u044f\u043d\u0446\u0435\u0432\u044b\u0435 \u043e\u0442\u0440\u0430\u0436\u0435\u043d\u0438\u044f', '\u041d\u0435\u043f\u0440\u044f\u043c\u043e\u0439 \u0441\u0432\u0435\u0442']
    : ['Reflections', 'Glossy reflections', 'Indirect light'];
  const rows = ['base', 'glossy', 'indirect'].map((key, i) => {
    if (status[key] === 'error') return `${names[i]}: ${ru?'\u043e\u0448\u0438\u0431\u043a\u0430':'failed'}`;
    if (status[key] === 'compiling') return `${names[i]}: ${ru?'\u043f\u043e\u0434\u0433\u043e\u0442\u043e\u0432\u043a\u0430':'preparing'}`;
    return null;
  }).filter(Boolean);
  return rows.length ? rows.join(' / ') : null;
}

export function attachProgressiveCoreStatus({rhi,signal,document:doc=document,language='en',compact=false,clock=()=>performance.now()}) {
  if(signal.aborted)return ()=>{};
  const label=doc.createElement('div'); label.setAttribute('role','status');
  label.style.cssText='position:fixed;left:12px;top:132px;max-width:520px;padding:8px;background:#281c10ee;color:#ffe1b1;z-index:49;font:12px monospace';
  let sourceStatus=null,reflectionStatus=null,lastSourceRead=-Infinity;
  const update=()=>{
    if(signal.aborted)return;
    const core=rhi.getCoreCompilationStatus();
    const now=clock();
    if(now-lastSourceRead>=200) {
      sourceStatus=rhi.getReliefSourceStatus?.();
      reflectionStatus=rhi.getReflectionCompilationStatus?.();
      lastSourceRead=now;
    }
    const reliefText=formatReliefPreparation(sourceStatus,now,language);
    const sourceText=[formatReflectionPreparation(reflectionStatus,language),
      reliefText ? `${language.startsWith('ru')?'\u0420\u0435\u043b\u044c\u0435\u0444':'Terrain'}: ${reliefText}` : null].filter(Boolean).join(' \u00b7 ');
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
