import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const begin = app.indexOf('function shouldUseCharacterShadowGeometry(');
const end = app.indexOf('function createSceneScope()', begin);
assert.ok(begin >= 0 && end > begin);
const policy = vm.runInNewContext(`${app.slice(begin,end)}; shouldUseCharacterShadowGeometry`, { URLSearchParams });

test('geometry-only host demand is strict loopback opt-in, never a public default', () => {
  for(const hostname of ['localhost','127.0.0.1','[::1]']) {
    assert.equal(policy({hostname,search:'?framePerf=1&characterShadowGeometry=1'}),true);
    for(const search of ['', '?characterShadowGeometry=1', '?framePerf=0&characterShadowGeometry=1',
      '?framePerf=1&characterShadowGeometry=0','?framePerf=1&characterShadowGeometry=1&characterShadowGeometry=1',
      '?framePerf=1&framePerf=1&characterShadowGeometry=1']) assert.equal(policy({hostname,search}),false);
  }
  for(const hostname of ['airengine.tech','192.168.2.80','localhost.evil.test']) {
    assert.equal(policy({hostname,search:'?framePerf=1&characterShadowGeometry=1'}),false);
  }
});

test('character system retains separate lazy generic and geometry packet owners', () => {
  const source = readFileSync(new URL('../engine/character/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    buildShadowBvh(');
  const finish = source.indexOf('    getSkinGpuInput()',start);
  assert.ok(start >= 0 && finish > start);
  const calls=[]; const positions={},indices={},model={};
  const factory=name=>(p,i)=>{assert.equal(p,positions);assert.equal(i,indices);calls.push(`${name}:create`);
    return { refit(...args){assert.deepEqual(args,[positions,uvs,model]);calls.push(`${name}:refit`);return name;},
      refitPositions(...args){assert.deepEqual(args,[positions,model]);calls.push(`${name}:positions`);return name;} };};
  const uvs={};
  const make = new Function('createCharacterShadowBvh','createCharacterShadowGeometryBvh','positions','indices','uvs','modelMatrix',
    `let shadowBvh=null,shadowGeometryBvh=null; return {${source.slice(start,finish)}};`);
  const api=make(factory('generic'),factory('geometry'),positions,indices,uvs,model);
  assert.equal(api.buildShadowBvh(),'generic');
  assert.equal(api.buildShadowBvh({geometryOnly:true}),'geometry');
  assert.equal(api.buildShadowBvh({geometryOnly:true}),'geometry');
  assert.equal(api.buildShadowBvh(),'generic');
  assert.deepEqual(calls,['generic:create','generic:refit','geometry:create','geometry:positions','geometry:positions','generic:refit']);
  assert.throws(()=>api.buildShadowBvh({geometryOnly:1}),TypeError);
  assert.match(source,/getShadowGpuInput\(\) \{\s*shadowBvh \?\?= createCharacterShadowBvh/);
});

test('same-owner local A/B toggle resets samples and captures detached raw data', () => {
  const start = app.indexOf('  if (characterShadowGeometryQA && framePerf) {');
  const end = app.indexOf('  if (framePerf && rhi.characterGpuRefit)', start);
  assert.ok(start >= 0 && end > start);
  const nodes = [], events = new Map();
  const document = { body: { append(node) { nodes.push(node); } }, createElement(tag) {
    return { tag, style: {}, children: [], append(...children) { this.children.push(...children); } };
  }, createTextNode(text) { return { text }; } };
  let resets = 0;
  const snapshot = { documentFocused: true, visibilityState: 'visible', sceneFrameCount: 240,
    cpuShadowBvh: { count: 120, median: 3 }, gpuFrame: { count: 120 }, samples: { cpuTotal: [9,10] } };
  const context = { document, characterShadowGeometryQA: true, characterShadowGeometry: true,
    rhi: { characterGpuRefit: false }, forceResetAccumulation: false,
    framePerf: { resetPresentationSamples() { resets++; }, snapshot(doc, raw) {
      assert.equal(doc, document); assert.equal(raw, true); return snapshot;
    } }, listenScene(node, type, callback) { events.set(node, { type, callback }); } };
  vm.runInNewContext(app.slice(start, end), context);
  assert.equal(nodes.length, 1);
  const [label, capture, report, download] = nodes[0].children;
  assert.equal(download.hidden, true);
  const toggle = label.children[0];
  assert.equal(toggle.checked, true);
  events.get(capture).callback();
  let result = JSON.parse(report.textContent);
  assert.equal(result.variant, 'geometry'); assert.equal(result.usable, true);
  assert.deepEqual(result.snapshot.samples.cpuTotal, [9,10]);
  assert.equal(download.hidden, false);
  assert.equal(download.download, 'shadow-geometry-ab.json');
  assert.equal(JSON.parse(decodeURIComponent(download.href.split(',')[1]))[0].variant, 'geometry');
  toggle.checked = false; events.get(toggle).callback();
  assert.equal(context.characterShadowGeometry, false);
  assert.equal(context.forceResetAccumulation, true); assert.equal(resets, 1);
  events.get(capture).callback(); result = JSON.parse(report.textContent);
  assert.equal(result.variant, 'generic'); assert.equal(result.capture, 2);
  context.rhi.characterGpuRefit = true;
  events.get(capture).callback(); assert.equal(JSON.parse(report.textContent).usable, false);
  context.rhi.characterGpuRefit = false; snapshot.documentFocused = false;
  events.get(capture).callback(); assert.equal(JSON.parse(report.textContent).usable, false);
  snapshot.documentFocused = true; snapshot.sceneFrameCount = 239;
  events.get(capture).callback(); assert.equal(JSON.parse(report.textContent).usable, false);
  for (let i = 0; i < 10; i++) events.get(capture).callback();
  const saved = JSON.parse(decodeURIComponent(download.href.split(',')[1]));
  assert.equal(saved.length, 8); assert.equal(saved.at(-1).capture, 15);
  assert.match(app,/document\.getElementById\('characterShadowGeometryQA'\)\?\.remove\(\)/);
});
