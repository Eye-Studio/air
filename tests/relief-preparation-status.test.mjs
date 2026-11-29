// Headless layout/CSS acceptance: tests/web-shader-checklist-layout-qa.html (Chromium; narrow ~500px width).
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatReliefPreparation as format, formatReflectionPreparation, formatPreparationChecklistRow, formatPreparationChecklist, flattenActivePipelinePreparation, selectPipelineCompileChecklistRows, mergeShaderChecklistRows, attachProgressiveCoreStatus as attach, shaderChecklistTelemetryAvailable, ordinaryShaderChecklistSeam, resolveShaderPreparationStatusAttach } from '../env/browser/progressive-core-status.mjs';

test('ordinary shader checklist attach follows RHI telemetry, not progressive core', () => {
  const rhi = {
    getCoreCompilationStatus: () => ({ state: 'ready' }),
    getReliefSourceStatus: () => ({ preparation: [{ id: 'trace', state: 'ready', queueMs: 1, preparationMs: 3 }] }),
  };
  assert.equal(shaderChecklistTelemetryAvailable(rhi), true);
  assert.equal(ordinaryShaderChecklistSeam(rhi), null);
  const resolved = resolveShaderPreparationStatusAttach({ progressiveCore: false, rhi, framePerfEnabled: true });
  assert.equal(resolved.attach, true);
  assert.equal(resolved.compact, true);
  assert.equal(resolved.shaderChecklistOnly, true);
  assert.equal(resolveShaderPreparationStatusAttach({ progressiveCore: true, rhi, framePerfEnabled: false }).shaderChecklistOnly, false);
  assert.equal(ordinaryShaderChecklistSeam(null), 'ordinary-rhi:shader-checklist-telemetry-unavailable');
  assert.equal(resolveShaderPreparationStatusAttach({ progressiveCore: false, rhi: null, framePerfEnabled: false }).seam,
    'ordinary-rhi:shader-checklist-telemetry-unavailable');
});

test('shaderChecklistOnly never shows progressive core preview or canonical summary', () => {
  const signal = new AbortController();
  let label;
  const doc = {
    body: { append(node) { label = node; } },
    createElement() {
      return { style: {}, hidden: false, textContent: '', setAttribute() {}, remove() {}, children: [],
        append(...kids) { this.children.push(...kids); } };
    },
  };
  const update = attach({
    document: doc, signal: signal.signal, compact: false, shaderChecklistOnly: true, clock: () => 0,
    rhi: {
      getCoreCompilationStatus: () => ({ state: 'preview' }),
      getReliefSourceStatus: () => null,
      getActivePipelinePreparationStatus: () => null,
    },
  });
  update();
  assert.equal(label.textContent, '');
  assert.doesNotMatch(label.textContent, /PREVIEW|Canonical|Preview|\u041f\u0440\u0435\u0434\u043f\u0440\u043e\u0441\u043c\u043e\u0442\u0440/);
  signal.abort();
});

test('ordinary checklist HUD stays hidden with telemetry but no preparation records', () => {
  const signal = new AbortController();
  const nodes = [];
  const doc = {
    createElement() {
      return { style: {}, hidden: false, textContent: '', setAttribute() {}, remove() {}, children: [],
        append(...kids) { this.children.push(...kids); } };
    },
    body: { append(node) { nodes.push(node); } },
  };
  attach({
    document: doc, signal: signal.signal, compact: true, shaderChecklistOnly: true, clock: () => 0,
    rhi: {
      getCoreCompilationStatus: () => ({ state: 'ready' }),
      getReliefSourceStatus: () => ({ current: 'full', preparation: [] }),
      getActivePipelinePreparationStatus: () => ({
        format: 'air-active-pipeline-preparation/v1', queued: [], preparing: [], terminal: [],
      }),
    },
  });
  assert.equal(nodes[0].hidden, true);
  assert.equal(nodes[0].children[1].hidden, true);
  signal.abort();
});

const activePipelineSnapshot = rows => Object.freeze({
  format: 'air-active-pipeline-preparation/v1',
  scope: 'active bank leaf preparation only; not getReliefSourceStatus target preparation',
  stageDistinction: 'combined-cache',
  capturedAtMs: 0,
  activeLeafId: null,
  activeLeafOwner: null,
  queued: [],
  preparing: [],
  terminal: rows,
});

test('reflection preparation distinguishes pending, failed and inactive subsystems', () => {
  assert.equal(formatReflectionPreparation(null), null);
  assert.equal(formatReflectionPreparation({base:'ready',glossy:'idle',indirect:'idle'}), null);
  assert.equal(formatReflectionPreparation({base:'compiling',glossy:'error'}), 'Reflections: preparing / Glossy reflections: failed');
  assert.match(formatReflectionPreparation({indirect:'compiling'}, 'ru'), /\u041d\u0435\u043f\u0440\u044f\u043c\u043e\u0439/);
});

test('queued terrain never masks active reflection preparation or its failure', () => {
  const signal = new AbortController(); let now=0, state='compiling', label, terrain=true;
  const doc={createElement:()=>({style:{},setAttribute(){},remove(){}}),body:{append:x=>{label=x;}}};
  const update=attach({document:doc,signal:signal.signal,compact:true,clock:()=>now,rhi:{
    getCoreCompilationStatus:()=>({state:'ready'}),
    getReliefSourceStatus:()=>terrain ? ({preparation:[{id:'trace',state:'queued',queuedAt:0}]}) : null,
    getReflectionCompilationStatus:()=>({base:state}),
  }});
  assert.equal(label.hidden,false);
  assert.equal(label.textContent,'Reflections: preparing \u00b7 Terrain: Shader queued: trace (0.0 s)');
  state='error';now=200;update();assert.match(label.textContent,/Reflections: failed/);
  terrain=false;now=400;update();assert.equal(label.hidden,false);
  assert.equal(label.textContent,'Reflections: failed');
  state='ready';now=600;update();assert.equal(label.hidden,true);
  signal.abort();
});

test('waiting, active work, failure and publication have distinct localized labels', () => {
  const status = { current: 'single-point-v3', requested: 'point-pair-v3-v4', state: 'compiling', preparation: [
    { id: 'trace', state: 'ready', preparationMs: 25 },
    { id: 'directLighting', state: 'preparing', startedAt: 0 } ] };
  assert.equal(format(status, 2500), 'Preparing shader: directLighting (2.5 s)');
  assert.match(format(status, 2500, 'ru'), /directLighting \(2.5 \u0441\)/);
  assert.doesNotMatch(format(status, NaN), /NaN|\(/);
  const queued = { ...status, preparation: [{ id: 'atmosphere', state: 'queued', queuedAt: 1000 }] };
  assert.equal(format(queued, 2500), 'Shader queued: atmosphere (1.5 s)');
  assert.equal(format({ ...status, state: 'prepared', preparation: [] }, 0), 'Terrain ready for publication: point-pair-v3-v4');
  assert.equal(format({ ...status, state: 'error', preparation: [{ id: 'glass', state: 'error' }] }, 0), 'Shader preparation failed: glass');
  assert.equal(format({ ...status, current: status.requested, state: 'ready', preparation: [] }, 0), null);
  assert.equal(format(null, 0), null);
  assert.equal(status.preparation[0].preparationMs, 25);
});

test('active pipeline checklist rows appear only for in-flight core or optional reflection', () => {
  const snap = activePipelineSnapshot([
    { id: 'trace', label: 'Trace · pipeline', state: 'ready', owner: null, queueMs: 1, preparationMs: 8 },
    { id: 'directLighting', label: 'Direct · pipeline', state: 'preparing', owner: 'direct', startedAt: 0, queuedAt: 0 },
    { id: 'glossyResolve', label: 'Glossy · pipeline', state: 'queued', owner: 'glossy', queuedAt: 0 },
    { id: 'glassHit', label: 'Glass · pipeline', state: 'ready', owner: 'glass', queueMs: 2, preparationMs: 4 },
  ]);
  const readyIdle = selectPipelineCompileChecklistRows(snap, { coreState: 'ready', reflectionStatus: null });
  assert.deepEqual(readyIdle.map(row => row.id).sort(), ['glassHit', 'trace']);
  const coreRows = selectPipelineCompileChecklistRows(snap, { coreState: 'compiling', reflectionStatus: null });
  assert.equal(coreRows.length, 2);
  assert.ok(coreRows.every(row => row.owner !== 'glossy' && row.owner !== 'glass'));
  const glossyRows = selectPipelineCompileChecklistRows(snap, {
    coreState: 'ready',
    reflectionStatus: { base: 'ready', glossy: 'compiling', indirect: 'idle' },
  });
  assert.deepEqual(glossyRows.map(row => row.id), ['glossyResolve']);
  const merged = mergeShaderChecklistRows(
    [{ id: 'trace', state: 'ready' }],
    [{ id: 'directLighting', state: 'preparing', startedAt: 0 }],
  );
  assert.deepEqual(merged.map(row => row.id), ['trace', 'directLighting']);
  assert.equal(mergeShaderChecklistRows([{ id: 'trace' }], [{ id: 'trace', state: 'queued' }]).length, 1);
  assert.equal(flattenActivePipelinePreparation(null).length, 0);
});

test('pipeline checklist retains terminal rows after core becomes ready for the same bank', () => {
  const signal = new AbortController();
  const nodes = [];
  const doc = {
    createElement() {
      return { style: {}, hidden: false, textContent: '', setAttribute() {}, remove() {}, children: [],
        append(...kids) { this.children.push(...kids); } };
    },
    body: { append(node) { nodes.push(node); } },
  };
  let now = 0;
  let coreState = 'compiling';
  const active = {
    format: 'air-active-pipeline-preparation/v1',
    queued: [],
    preparing: [],
    terminal: [{ id: 'trace', label: 'Trace · pipeline', state: 'ready', owner: null, queueMs: 2, preparationMs: 40 }],
  };
  const update = attach({
    document: doc, signal: signal.signal, compact: true, clock: () => now,
    rhi: {
      getCoreCompilationStatus: () => ({ state: coreState }),
      getReliefSourceStatus: () => ({ current: 'full', preparation: [] }),
      getActivePipelinePreparationStatus: () => active,
    },
  });
  const list = nodes[0].children[2];
  assert.match(list.textContent, /ready: Trace.*40 ms/);
  coreState = 'ready';
  now = 200;
  update();
  assert.match(list.textContent, /ready: Trace.*40 ms/);
  signal.abort();
});

test('pipeline checklist clears pipeline rows when authoritative snapshot is empty', () => {
  const signal = new AbortController();
  const nodes = [];
  const doc = {
    createElement() {
      return { style: {}, hidden: false, textContent: '', setAttribute() {}, remove() {}, children: [],
        append(...kids) { this.children.push(...kids); } };
    },
    body: { append(node) { nodes.push(node); } },
  };
  const fullBankTerminal = {
    format: 'air-active-pipeline-preparation/v1',
    queued: [], preparing: [],
    terminal: [{ id: 'trace', state: 'ready', owner: null, queueMs: 1, preparationMs: 9 }],
  };
  const emptyPipeline = { format: 'air-active-pipeline-preparation/v1', queued: [], preparing: [], terminal: [] };
  let now = 0;
  let pipelineSnap = fullBankTerminal;
  const update = attach({
    document: doc, signal: signal.signal, compact: true, clock: () => now,
    rhi: {
      getCoreCompilationStatus: () => ({ state: 'ready' }),
      getReliefSourceStatus: () => ({ current: 'full', preparation: [] }),
      getActivePipelinePreparationStatus: () => pipelineSnap,
    },
  });
  const list = nodes[0].children[2];
  assert.match(list.textContent, /ready: trace/);
  pipelineSnap = emptyPipeline;
  now = 200;
  update();
  assert.equal(list.textContent, '');
  signal.abort();
});

test('core compile telemetry merges into checklist until canonical core is ready', () => {
  const signal = new AbortController();
  const nodes = [];
  const doc = {
    createElement() {
      return { style: {}, hidden: false, textContent: '', setAttribute() {}, remove() {}, children: [],
        append(...kids) { this.children.push(...kids); } };
    },
    body: { append(node) { nodes.push(node); } },
  };
  const active = {
    format: 'air-active-pipeline-preparation/v1',
    queued: [],
    preparing: [{ id: 'atmosphere', label: 'Atmosphere · pipeline', state: 'preparing', owner: null, startedAt: 0, queuedAt: 0 }],
    terminal: [{ id: 'trace', label: 'Trace · pipeline', state: 'ready', owner: null, queueMs: 1, preparationMs: 12 }],
  };
  attach({
    document: doc, signal: signal.signal, compact: true, clock: () => 500,
    rhi: {
      getCoreCompilationStatus: () => ({ state: 'compiling' }),
      getReliefSourceStatus: () => null,
      getActivePipelinePreparationStatus: () => active,
    },
  });
  const list = nodes[0].children[2];
  assert.match(list.textContent, /ready: Trace/);
  assert.match(list.textContent, /preparing: Atmosphere/);
  signal.abort();
});

test('preparation checklist lists tracked snapshot rows with live elapsed or retained ms', () => {
  const prep = [
    { id: 'trace', state: 'ready', queueMs: 12, preparationMs: 840 },
    { id: 'directLighting', state: 'preparing', startedAt: 1000 },
    { id: 'glass', state: 'error', queueMs: 3, preparationMs: 11 },
    { id: 'atmosphere', state: 'queued', queuedAt: 500 },
    { id: 'specular', state: 'cancelled', queueMs: 1, durationMs: 9 },
  ];
  assert.equal(formatPreparationChecklistRow(prep[0], 0), 'ready: trace (queue 12 ms, 840 ms)');
  assert.equal(formatPreparationChecklistRow(prep[1], 3500), 'preparing: directLighting (2.5 s)');
  assert.equal(formatPreparationChecklistRow(prep[3], 1200), 'queued: atmosphere (0.7 s)');
  assert.deepEqual(formatPreparationChecklist([], 0), []);
  assert.equal(formatPreparationChecklist(prep, 1200).length, 5);
  assert.match(formatPreparationChecklistRow(prep[0], 0, 'ru'), /\u0433\u043e\u0442\u043e\u0432: trace/);
});

test('compact ready hides panel only when no source text and no tracked checklist rows', () => {
  const signal = new AbortController();
  const nodes = [];
  const doc = {
    createElement() {
      return { style: {}, hidden: false, textContent: '', setAttribute() {}, remove() {}, children: [],
        append(...kids) { this.children.push(...kids); } };
    },
    body: { append(node) { nodes.push(node); } },
  };
  let now = 0;
  let status = {
    current: 'point-pair-v3-v4', requested: 'point-pair-v3-v4', state: 'ready',
    preparation: [{ id: 'trace', state: 'ready', queueMs: 4, preparationMs: 90 }],
  };
  const update = attach({
    document: doc, signal: signal.signal, compact: true, clock: () => now, rhi: {
      getCoreCompilationStatus: () => ({ state: 'ready' }),
      getReliefSourceStatus: () => status,
    },
  });
  const panel = nodes[0];
  const toggle = panel.children[1];
  assert.equal(panel.hidden, false);
  assert.equal(toggle.hidden, false);
  assert.equal(panel.textContent, '');
  status = { ...status, preparation: [] };
  now = 400;
  update();
  assert.equal(panel.hidden, true);
  signal.abort();
});

test('shader checklist refresh keeps expansion and panel keydown stays scoped', () => {
  const signal = new AbortController();
  const listeners = new WeakMap();
  const nodes = [];
  let stopCount = 0;
  const doc = {
    createElement() {
      const el = { style: {}, hidden: false, textContent: '', id: '', attrs: {},
        setAttribute(name, value) { el.attrs[name] = value; }, children: [],
        append(...kids) { el.children.push(...kids); for (const c of kids) c.parent = el; },
        addEventListener(type, fn) {
          const bag = listeners.get(el) ?? {};
          bag[type] = fn;
          listeners.set(el, bag);
        },
        remove() { nodes.splice(nodes.indexOf(el), 1); } };
      return el;
    },
    body: {
      append(node) { nodes.push(node); },
      addEventListener(type, fn) { listeners.set(doc.body, { ...(listeners.get(doc.body) ?? {}), [type]: fn }); },
    },
  };
  const status = {
    preparation: [{ id: 'trace', state: 'ready', queueMs: 2, preparationMs: 40 }],
  };
  const update = attach({
    document: doc, signal: signal.signal, compact: true, clock: () => 0, rhi: {
      getCoreCompilationStatus: () => ({ state: 'ready' }),
      getReliefSourceStatus: () => status,
    },
  });
  const panel = nodes[0];
  const toggle = panel.children[1];
  const list = panel.children[2];
  listeners.get(toggle).click();
  assert.equal(list.hidden, false);
  update();
  assert.equal(list.hidden, false);
  const panelEvent = { key: 'a', stopPropagation() { stopCount++; } };
  listeners.get(panel).keydown(panelEvent);
  assert.equal(stopCount, 1);
  const bodyEvent = { key: 'a', stopPropagation() { stopCount++; } };
  listeners.get(doc.body)?.keydown?.(bodyEvent);
  assert.equal(stopCount, 1);
  signal.abort();
});

test('shader checklist stays collapsed by default and expands from panel input only', () => {
  const signal = new AbortController();
  const listeners = new WeakMap();
  const nodes = [];
  const doc = {
    createElement() {
      const el = { style: {}, hidden: false, textContent: '', id: '', attrs: {},
        setAttribute(name, value) { el.attrs[name] = value; }, children: [],
        append(...kids) { el.children.push(...kids); for (const c of kids) c.parent = el; },
        addEventListener(type, fn) {
          const bag = listeners.get(el) ?? {};
          bag[type] = fn;
          listeners.set(el, bag);
        },
        remove() { nodes.splice(nodes.indexOf(el), 1); } };
      return el;
    },
    body: { append(node) { nodes.push(node); } },
  };
  attach({
    document: doc, signal: signal.signal, compact: true, clock: () => 0, rhi: {
      getCoreCompilationStatus: () => ({ state: 'ready' }),
      getReliefSourceStatus: () => ({
        preparation: [
          { id: 'trace', state: 'ready', queueMs: 4, preparationMs: 90 },
          { id: 'directLighting', state: 'preparing', startedAt: 0 },
        ],
      }),
    },
  });
  const panel = nodes[0];
  const toggle = panel.children[1];
  const list = panel.children[2];
  assert.equal(toggle.hidden, false);
  assert.equal(list.hidden, true);
  assert.match(list.textContent, /ready: trace/);
  listeners.get(toggle).click();
  assert.equal(list.hidden, false);
  assert.equal(toggle.attrs['aria-expanded'], 'true');
  listeners.get(toggle).keydown({ key: ' ', preventDefault() {} });
  assert.equal(list.hidden, true);
  assert.equal(toggle.attrs['aria-expanded'], 'false');
  signal.abort();
});

test('compact status stays visible for source work after core readiness and releases on abort', () => {
  const signal = new AbortController(); let reads = 0, sourceReads = 0, removed = false, now = 0, panel;
  const doc = {
    createElement() {
      return { style: {}, hidden: false, textContent: '', setAttribute() {}, addEventListener() {},
        remove() { removed = true; }, children: [],
        append(...kids) { this.children.push(...kids); } };
    },
    body: { append(value) { panel = value; } },
  };
  let status = { current: 'single-point-v3', requested: 'point-pair-v3-v4', state: 'compiling',
    preparation: [{ id: 'atmosphere', state: 'preparing', startedAt: 0 }] };
  const update = attach({ document: doc, signal: signal.signal, compact: true, language: 'ru', clock: () => now, rhi: {
    getCoreCompilationStatus() { reads++; return { state: 'ready' }; },
    getReliefSourceStatus() { sourceReads++; return status; },
  } });
  assert.equal(panel.hidden, false); assert.match(panel.textContent, /atmosphere/);
  now = 100; update(); assert.equal(sourceReads, 1);
  status = { ...status, current: status.requested, state: 'ready', preparation: [] };
  now = 200;
  update(); assert.equal(panel.hidden, true);
  const before = reads; signal.abort(); update(); assert.equal(reads, before); assert.equal(removed, true);
});