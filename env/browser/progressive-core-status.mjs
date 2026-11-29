function sanitizeId(value) {
  return typeof value === 'string' ? value.replace(/[\r\n\t]/g, ' ').slice(0, 80) : '?';
}

export function formatReliefPreparation(status, nowMs, language='en') {
  if (!status) return null;
  const ru = typeof language === 'string' && language.startsWith('ru');
  const rows = Array.isArray(status.preparation) ? status.preparation : [];
  const row = rows.find(item => item.state === 'preparing') || rows.find(item => item.state === 'queued');
  const id = sanitizeId;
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

/** One relief-bank preparation snapshot row (immutable RHI record). */
export function formatPreparationChecklistRow(row, nowMs, language='en') {
  if (!row || typeof row !== 'object') return null;
  const ru = typeof language === 'string' && language.startsWith('ru');
  const state = row.state;
  if (state !== 'queued' && state !== 'preparing' && state !== 'ready' && state !== 'error' && state !== 'cancelled') {
    return null;
  }
  const stateLabel = ru
    ? ({queued:'\u043e\u0447\u0435\u0440\u0435\u0434\u044c',preparing:'\u043f\u043e\u0434\u0433\u043e\u0442\u043e\u0432\u043a\u0430',ready:'\u0433\u043e\u0442\u043e\u0432',error:'\u043e\u0448\u0438\u0431\u043a\u0430',cancelled:'\u043e\u0442\u043c\u0435\u043d\u0430'}[state])
    : state;
  const name = sanitizeId(row.label || row.id);
  let timing = '';
  if (state === 'queued' || state === 'preparing') {
    const anchor = state === 'preparing' ? row.startedAt : row.queuedAt;
    if (Number.isFinite(anchor) && Number.isFinite(nowMs)) {
      const sec = Math.max(0, nowMs - anchor) / 1000;
      timing = ` (${sec.toFixed(1)} ${ru ? '\u0441' : 's'})`;
    }
  } else {
    const parts = [];
    if (Number.isFinite(row.queueMs)) parts.push(`${ru ? '\u043e\u0447\u0435\u0440\u044c' : 'queue'} ${row.queueMs.toFixed(0)} ms`);
    if (Number.isFinite(row.preparationMs)) parts.push(`${row.preparationMs.toFixed(0)} ms`);
    if (parts.length) timing = ` (${parts.join(', ')})`;
  }
  return `${stateLabel}: ${name}${timing}`;
}

export function formatPreparationChecklist(rows, nowMs, language='en') {
  if (!Array.isArray(rows) || !rows.length) return [];
  return rows.map(row => formatPreparationChecklistRow(row, nowMs, language)).filter(Boolean);
}

const REFLECTION_TRANSPORT_OWNERS = new Set(['glass', 'specular', 'glossy', 'indirect']);

export function flattenActivePipelinePreparation(snapshot) {
  if (!snapshot || snapshot.format !== 'air-active-pipeline-preparation/v1') return [];
  return [...snapshot.queued, ...snapshot.preparing, ...snapshot.terminal];
}

export function reflectionPipelineOwners(reflectionStatus) {
  const owners = new Set();
  if (!reflectionStatus) return owners;
  const track = key => {
    const phase = reflectionStatus[key];
    if (phase === 'compiling' || phase === 'error') {
      if (key === 'base') { owners.add('glass'); owners.add('specular'); owners.add('direct'); }
      else owners.add(key);
    }
  };
  track('base'); track('glossy'); track('indirect');
  return owners;
}

export function reflectionPipelinePhaseActive(reflectionStatus) {
  if (!reflectionStatus) return false;
  return ['base', 'glossy', 'indirect'].some(key => {
    const phase = reflectionStatus[key];
    return phase === 'compiling' || phase === 'error';
  });
}

const PIPELINE_TERMINAL = new Set(['ready', 'error', 'cancelled']);

function filterInFlightPipelineRows(rows, { coreActive, reflectionActive, reflectionOwners }) {
  return rows.filter(row => {
    const owner = row.owner;
    if (reflectionActive && owner && reflectionOwners.has(owner)) return true;
    if (reflectionActive && reflectionOwners.has('direct') && !owner
        && (row.id === 'atmosphere' || row.id === 'atmosphereClouds')) return true;
    if (!coreActive) return false;
    if (owner && REFLECTION_TRANSPORT_OWNERS.has(owner)) return reflectionOwners.has(owner);
    return true;
  });
}

/** Active-bank leaf rows: in-flight core or reflection work, or terminal rows with retained ms when idle. */
export function selectPipelineCompileChecklistRows(snapshot, { coreState, reflectionStatus }) {
  const rows = flattenActivePipelinePreparation(snapshot);
  const coreActive = coreState !== 'ready' && coreState !== 'closed';
  const reflectionOwners = reflectionPipelineOwners(reflectionStatus);
  const reflectionActive = reflectionPipelinePhaseActive(reflectionStatus);
  if (coreActive || reflectionActive) {
    return filterInFlightPipelineRows(rows, { coreActive, reflectionActive, reflectionOwners });
  }
  return rows.filter(row => PIPELINE_TERMINAL.has(row.state));
}

export function mergeShaderChecklistRows(reliefRows, pipelineRows) {
  const seen = new Set();
  const merged = [];
  for (const row of [...reliefRows, ...pipelineRows]) {
    const id = row?.id;
    if (typeof id !== 'string' || seen.has(id)) continue;
    seen.add(id);
    merged.push(row);
  }
  return merged;
}

/** Authoritative WebGPU pro-pipeline hooks; not a substitute for non-empty preparation records. */
export function shaderChecklistTelemetryAvailable(rhi) {
  if (!rhi || typeof rhi !== 'object') return false;
  return typeof rhi.getReliefSourceStatus === 'function'
    || typeof rhi.getActivePipelinePreparationStatus === 'function';
}

/** When ordinary scenes lack RHI preparation telemetry, the checklist host must not attach. */
export function ordinaryShaderChecklistSeam(rhi) {
  return shaderChecklistTelemetryAvailable(rhi) ? null
    : 'ordinary-rhi:shader-checklist-telemetry-unavailable';
}

export function resolveShaderPreparationStatusAttach({ progressiveCore, rhi, framePerfEnabled }) {
  if (progressiveCore) {
    return Object.freeze({ attach: true, compact: !framePerfEnabled, shaderChecklistOnly: false, seam: null });
  }
  if (shaderChecklistTelemetryAvailable(rhi)) {
    return Object.freeze({ attach: true, compact: true, shaderChecklistOnly: true, seam: null });
  }
  return Object.freeze({
    attach: false, compact: false, shaderChecklistOnly: false,
    seam: ordinaryShaderChecklistSeam(rhi),
  });
}

export function attachProgressiveCoreStatus({rhi,signal,document:doc=document,language='en',compact=false,shaderChecklistOnly=false,clock=()=>performance.now()}) {
  if(signal.aborted)return ()=>{};
  const ru = language.startsWith('ru');
  const panel=doc.createElement('div');
  panel.setAttribute('role','status');
  panel.style.cssText='position:fixed;left:12px;top:132px;max-width:520px;padding:8px;background:#281c10ee;color:#ffe1b1;z-index:49;font:12px monospace';
  const summary=doc.createElement('span');
  summary.style.cssText='display:block';
  const toggle=doc.createElement('button');
  toggle.type='button';
  toggle.hidden=true;
  toggle.style.cssText='margin:4px 0 0;padding:2px 6px;font:inherit;color:inherit;background:#3a2816;border:1px solid #6b4f2a;cursor:pointer';
  toggle.textContent=ru?'\u041f\u043e\u043a\u0430\u0437\u0430\u0442\u044c \u0448\u0435\u0439\u0434\u0435\u0440\u044b':'Show shaders';
  const list=doc.createElement('div');
  list.hidden=true;
  list.setAttribute('role','region');
  list.setAttribute('aria-label',ru?'\u0421\u043f\u0438\u0441\u043e\u043a \u043f\u043e\u0434\u0433\u043e\u0442\u043e\u0432\u043a\u0438 \u0448\u0435\u0439\u0434\u0435\u0440\u043e\u0432 \u043f\u0430\u0439\u043f\u043b\u0430\u0439\u043d\u0430': 'Pipeline shader preparation checklist');
  list.style.cssText='margin:4px 0 0;max-height:160px;overflow:auto;white-space:pre-wrap;line-height:1.35';
  const appendChildren=(parent,...kids)=>{
    if(typeof parent.append==='function') parent.append(...kids);
    else if(typeof parent.appendChild==='function') for(const kid of kids) parent.appendChild(kid);
    else parent.children=kids;
  };
  appendChildren(panel,summary,toggle,list);
  Object.defineProperty(panel,'textContent',{get:()=>summary.textContent,set:v=>{summary.textContent=v;},configurable:true});
  let expanded=false;
  const setExpanded=(open)=>{
    expanded=open;
    toggle.setAttribute('aria-expanded',open?'true':'false');
    toggle.textContent=open
      ? (ru?'\u0421\u043a\u0440\u044b\u0442\u044c \u0448\u0435\u0439\u0434\u0435\u0440\u044b':'Hide shaders')
      : (ru?'\u041f\u043e\u043a\u0430\u0437\u0430\u0442\u044c \u0448\u0435\u0439\u0434\u0435\u0440\u044b':'Show shaders');
    list.hidden=!open;
  };
  toggle.setAttribute('aria-controls','reliefShaderChecklist');
  list.id='reliefShaderChecklist';
  const bind=(el,type,fn)=>{ if(typeof el.addEventListener==='function') el.addEventListener(type,fn,{signal}); };
  bind(toggle,'click',()=>setExpanded(!expanded));
  bind(toggle,'keydown',event=>{
    if(event.key!=='Enter'&&event.key!==' ')return;
    event.preventDefault();
    setExpanded(!expanded);
  });
  bind(panel,'keydown',event=>event.stopPropagation());
  let sourceStatus=null,reflectionStatus=null,pipelineStatus=null,lastSourceRead=-Infinity;
  const update=()=>{
    if(signal.aborted)return;
    const core=rhi.getCoreCompilationStatus();
    const now=clock();
    if(now-lastSourceRead>=200) {
      sourceStatus=rhi.getReliefSourceStatus?.();
      reflectionStatus=rhi.getReflectionCompilationStatus?.();
      pipelineStatus=rhi.getActivePipelinePreparationStatus?.() ?? null;
      lastSourceRead=now;
    }
    const reliefText=formatReliefPreparation(sourceStatus,now,language);
    const sourceText=[formatReflectionPreparation(reflectionStatus,language),
      reliefText ? `${language.startsWith('ru')?'\u0420\u0435\u043b\u044c\u0435\u0444':'Terrain'}: ${reliefText}` : null].filter(Boolean).join(' \u00b7 ');
    const reliefRows=Array.isArray(sourceStatus?.preparation)?sourceStatus.preparation:[];
    const pipelineRows=selectPipelineCompileChecklistRows(pipelineStatus,{coreState:core.state,reflectionStatus});
    const checklist=formatPreparationChecklist(mergeShaderChecklistRows(reliefRows,pipelineRows),now,language);
    const hasChecklist=checklist.length>0;
    panel.hidden=compact && core.state==='ready' && !sourceText && !hasChecklist;
    toggle.hidden=!hasChecklist;
    if(hasChecklist) {
      list.textContent=checklist.join('\n');
    } else {
      setExpanded(false);
      list.textContent='';
    }
    if(shaderChecklistOnly) {
      summary.textContent=sourceText || '';
      return;
    }
    if(core.state==='ready' && sourceText) { summary.textContent=sourceText; return; }
    if(compact && core.state==='ready' && !sourceText && hasChecklist) {
      summary.textContent='';
      return;
    }
    if(compact) {
      summary.textContent=core.state==='error'
        ? `${ru?'\u041e\u0448\u0438\u0431\u043a\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043a\u0438 \u043e\u0441\u0432\u0435\u0449\u0435\u043d\u0438\u044f':'Lighting preparation failed'}: ${core.error}`
        :ru?'\u041f\u0440\u0435\u0434\u043f\u0440\u043e\u0441\u043c\u043e\u0442\u0440: \u043e\u0441\u0432\u0435\u0449\u0435\u043d\u0438\u0435 \u0435\u0449\u0451 \u0437\u0430\u0433\u0440\u0443\u0436\u0430\u0435\u0442\u0441\u044f.':'Preview: lighting is still loading.';
      if(sourceText)summary.textContent+=' \u00b7 '+sourceText;
      return;
    }
    summary.textContent=core.state==='ready'?'Canonical core ready; optional reflection preparation is separate'
      :core.state==='error'?`PREVIEW FAILED: ${core.error}; not final rendering`
      :`PREVIEW: GBuffer geometry only; canonical core ${core.state}; not final rendering`;
    if(sourceText)summary.textContent+=' \u00b7 '+sourceText;
  };
  update();doc.body.append(panel);
  signal.addEventListener('abort',()=>panel.remove(),{once:true});
  return update;
}