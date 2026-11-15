export function attachTransmissionStatus({rhi,signal,document:doc=document,language='en'}) {
  if (signal.aborted) return () => {};
  const ru = language.startsWith('ru');
  const panel = doc.createElement('div'), label = doc.createElement('span'), retry = doc.createElement('button');
  panel.setAttribute('role','status');
  panel.style.cssText='position:fixed;left:12px;top:184px;max-width:520px;padding:8px;background:#281c10ee;color:#ffe1b1;z-index:49;font:12px monospace';
  retry.textContent = ru ? 'Повторить' : 'Retry';
  panel.append(label,retry);
  const update = () => {
    if (signal.aborted) return;
    const status = rhi.getTransmissionCompilationStatus();
    const stateText = ru ? ({unrequested:'ожидание видимой поверхности',compiling:'компиляция',prepared:'готово к включению',error:'ошибка',closed:'закрыто'}[status.state] ?? status.state) : status.state;
    label.textContent = status.state === 'ready'
      ? ru ? 'Преломления готовы' : 'Primary transmission ready'
      : status.state === 'unrequested'
        ? ru ? 'Преломления: не запрошены. Подготовка начнётся при обнаружении подходящей поверхности.'
          : 'Primary transmission: not requested. Preparation starts when an eligible surface is detected.'
      : ru ? `Преломления: ${stateText}. Стекло и вода временно непрозрачны; это не окончательный вид. ${status.error ?? ''}`
        : `Primary transmission: ${status.state}. Glass/water temporarily opaque; not final rendering. ${status.error ?? ''}`;
    retry.hidden = status.state !== 'error';
  };
  retry.addEventListener('click',() => {
    retry.disabled = true;
    Promise.resolve().then(() => rhi.retryTransmissionPreparation()).catch(() => {}).finally(() => {
      retry.disabled = false;
      update();
    });
  },{signal});
  update(); doc.body.append(panel);
  signal.addEventListener('abort',() => panel.remove(),{once:true});
  return update;
}
