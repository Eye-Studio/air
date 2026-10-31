import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../shaders/webgpu/', import.meta.url);
const selectorSource = readFileSync(new URL('wgsl-module-selector.js', root), 'utf8');
const glassSource = readFileSync(new URL('ray-glass-transport-builder.js', root), 'utf8');
const context = vm.createContext({ window: {} });
vm.runInContext(selectorSource, context);
const selector = context.window.EngineWgslModuleSelector;
const names = ['functionRange', 'maskStageComments', 'stageHelperRanges',
  'removeStageWrappers', 'selectStageHelperSource', 'selectStageModuleSource'];

test('common-prefix builtin is admitted without allowing unresolved lookalikes or builtin shadowing', () => {
  const source = 'fn unused() {} fn main() { let v = countLeadingZeros(7u); }';
  assert.equal(selector.selectStageModuleSource(source, 'main'), source.replace('fn unused() {}', ''));
  assert.throws(() => selector.selectStageModuleSource('fn main() { countLeadingZero(7u); }', 'main'), /Unknown/);
  assert.throws(() => selector.selectStageModuleSource('fn countLeadingZeros() {} fn main() {}', 'main'));
});

test('standalone owner exposes all six helpers without loading glass', () => {
  assert.equal(context.window.EngineGlassTransportBuilder, undefined);
  assert.ok(Object.isFrozen(selector));
  assert.deepEqual(Object.keys(selector).sort(), [...names].sort());
  for (const name of names) assert.equal(typeof selector[name], 'function', name);
});

test('comment masking and function ranges preserve original source offsets', () => {
  const source = '// fn leaf() {}\r\n/* outer /* } */ */\nfn leaf() { /* } */ if (true) {} }';
  const masked = selector.maskStageComments(source);
  assert.equal(masked.length, source.length);
  assert.equal(masked.replace(/[^\r\n]/g, ''), source.replace(/[^\r\n]/g, ''));
  const range = selector.functionRange(source, 'leaf');
  assert.equal(range.start, source.lastIndexOf('fn leaf'));
  assert.equal(range.end, source.length);
  assert.equal(range.text, source.slice(range.start));
  assert.throws(() => selector.functionRange('fn leaf() {} fn leaf() {}', 'leaf'), /Expected one/);
  assert.throws(() => selector.functionRange('fn leaf() {', 'leaf'), /Unclosed/);
  assert.throws(() => selector.maskStageComments('/* unclosed'), /Unclosed/);
});

test('helper closure retains exact transitive bodies and external roots', () => {
  const leaf = 'fn leaf() -> f32 { /* unchanged */ return sqrt(4.0); }';
  const middle = 'fn middle() -> f32 { return leaf(); }';
  const externalRoot = 'fn externalRoot() {}';
  const helpers = `${leaf}\n${middle}\nfn dead() {}\n${externalRoot}`;
  assert.deepEqual(Array.from(selector.stageHelperRanges(helpers), r => r.name),
    ['leaf', 'middle', 'dead', 'externalRoot']);
  assert.equal(selector.selectStageHelperSource(helpers, 'middle();',
    'fn outside() { externalRoot(); }'), `${leaf}\n${middle}\n${externalRoot}`);
});

test('helper selection rejects malformed, colliding and unresolved unused helpers', () => {
  for (const helpers of ['const x = 1;', 'fn bad() {', 'fn bad() {} fn bad() {}',
    'fn unused() { missing(); }', '/* unclosed']) {
    assert.throws(() => selector.selectStageHelperSource(helpers, '', ''), undefined, helpers);
  }
  assert.throws(() => selector.selectStageHelperSource('fn same() {}', '', 'fn same() {}'), /collision/);
  assert.throws(() => selector.selectStageHelperSource('', 'missing();', ''), /Unknown/);
  assert.throws(() => selector.selectStageHelperSource(null, '', ''), /requires/);
});

test('wrapper removal rejects retained calls and ignores comment-only calls', () => {
  assert.equal(selector.removeStageWrappers('fn wrap() {}\n// wrap()\nfn main() {}', ['wrap']),
    '\n// wrap()\nfn main() {}');
  assert.throws(() => selector.removeStageWrappers('fn wrap() {} fn main() { wrap(); }', ['wrap']), /Retained/);
  assert.throws(() => selector.removeStageWrappers('fn main() {}', ['wrap']), /Expected one/);
});

test('module closure preserves globals, attributes, nested template calls and exact bodies', () => {
  const dead = '@vertex fn unused() { let v = vec3<f32>(1.0); }';
  const source = `struct S { x: f32, }\nalias Scalar = f32;\nconst init = root();
fn root() -> f32 { return 2.0; }
fn count() -> u32 { return 2u; }
fn leaf() -> Scalar { /* nested /* } */ */ return Scalar(1.0); }
${dead}
@compute @workgroup_size(1) fn main() { let s = S(leaf()); let a = array<f32, (count())>(); }`;
  const selected = selector.selectStageModuleSource(source, 'main');
  assert.equal(selected, source.replace(dead, ''));
  assert.equal(selector.selectStageModuleSource(selected, 'main'), selected);
});

test('module selection fails closed on malformed and unresolved omitted code', () => {
  for (const source of [
    'fn unused() { missing(); } fn main() {}',
    'fn unused() { missing<array<vec2<f32>, (1 << 2)>>(); } fn main() {}',
    'fn unused() { let a = array<f32, (missing())>(); } fn main() {}',
    'const x = missing(); fn main() {}',
    'fn main() {} fn main() {}', 'fn normalize() {} fn main() {}',
    'struct S {} fn S() {} fn main() {}',
    'fn main {}', 'fn main( {}', 'fn main() {', 'fn main() { ] }',
    'fn main() -> f32; {}', 'fn main() { fn nested() {} }',
    '@unknown fn unused() {} fn main() {}', 'alias S; fn main() {}',
    'var<storage x; fn main() {}', '/* unclosed',
  ]) assert.throws(() => selector.selectStageModuleSource(source, 'main'), undefined, source);
  assert.throws(() => selector.selectStageModuleSource('fn other() {}', 'main'), /Missing.*entry/);
  assert.throws(() => selector.selectStageModuleSource(null, 'main'), /requires/);
});

test('glass compatibility aliases have owner identity and require explicit load order', () => {
  assert.throws(() => vm.runInNewContext(glassSource, { window: {} }), /EngineWgslModuleSelector required/);
  const scope = vm.createContext({ window: {} });
  vm.runInContext(selectorSource, scope);
  vm.runInContext(glassSource, scope);
  for (const name of names) {
    assert.equal(scope.window.EngineGlassTransportBuilder[name], scope.window.EngineWgslModuleSelector[name], name);
  }
  for (const name of ['structFields', 'layout', 'declaration', 'generateGlassStages', 'generateGlassContinuations']) {
    assert.equal(typeof scope.window.EngineGlassTransportBuilder[name], 'function', name);
    assert.equal(scope.window.EngineWgslModuleSelector[name], undefined, name);
  }
});
