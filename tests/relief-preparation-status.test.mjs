import test from 'node:test';
import assert from 'node:assert/strict';
import { formatReliefPreparation as format, formatReflectionPreparation, attachProgressiveCoreStatus as attach } from '../env/browser/progressive-core-status.mjs';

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

test('compact status stays visible for source work after core readiness and releases on abort', () => {
  const signal = new AbortController(); let reads = 0, sourceReads = 0, removed = false, now = 0;
  const label = { style: {}, setAttribute() {}, remove() { removed = true; }, textContent: '' };
  const doc = { createElement() { return label; }, body: { append(value) { assert.equal(value, label); } } };
  let status = { current: 'single-point-v3', requested: 'point-pair-v3-v4', state: 'compiling',
    preparation: [{ id: 'atmosphere', state: 'preparing', startedAt: 0 }] };
  const update = attach({ document: doc, signal: signal.signal, compact: true, language: 'ru', clock: () => now, rhi: {
    getCoreCompilationStatus() { reads++; return { state: 'ready' }; },
    getReliefSourceStatus() { sourceReads++; return status; },
  } });
  assert.equal(label.hidden, false); assert.match(label.textContent, /atmosphere/);
  now = 100; update(); assert.equal(sourceReads, 1);
  status = { ...status, current: status.requested, state: 'ready', preparation: [] };
  now = 200;
  update(); assert.equal(label.hidden, true);
  const before = reads; signal.abort(); update(); assert.equal(reads, before); assert.equal(removed, true);
});
