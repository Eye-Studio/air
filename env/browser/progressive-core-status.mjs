export function attachProgressiveCoreStatus({rhi,signal,document:doc=document,language='en'}) {
  if(signal.aborted)return ()=>{};
  const ru = typeof language === 'string' && language.toLowerCase().startsWith('ru');
  const label=doc.createElement('div'); label.setAttribute('role','status');
  label.style.cssText='position:fixed;left:12px;top:132px;max-width:520px;padding:8px;background:#281c10ee;color:#ffe1b1;z-index:49;font:12px monospace';
  const update=()=>{
    if(signal.aborted)return;
    const core=rhi.getCoreCompilationStatus();
    const stateText = ru ? ({preview:'ожидание',compiling:'компиляция',prepared:'готово к включению',closed:'закрыто'}[core.state] ?? 'ожидание') : core.state;
    label.textContent=core.state==='ready'
      ? ru ? 'Основной рендер готов; отражения подготавливаются отдельно' : 'Canonical core ready; optional reflection preparation is separate'
      :core.state==='error'
        ? ru ? `Ошибка основного рендера: ${core.error}; предварительный вид не окончательный` : `PREVIEW FAILED: ${core.error}; not final rendering`
        :ru ? `Предварительный вид: только геометрия; основной рендер — ${stateText}; это не окончательный вид`
          :`PREVIEW: GBuffer geometry only; canonical core ${core.state}; not final rendering`;
  };
  update();doc.body.append(label);
  signal.addEventListener('abort',()=>label.remove(),{once:true});
  return update;
}
