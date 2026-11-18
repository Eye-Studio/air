import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { buildHtml, extractScripts } from '../tools/build.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('source index keeps module-ready and modules.mjs before app.js', () => {
  const { classicBefore, classicAfter, modules } = extractScripts(read('index.html'));
  assert.ok(classicBefore.includes('env/browser/module-ready.js'));
  assert.deepEqual(modules, ['env/browser/modules.mjs']);
  assert.ok(classicAfter.includes('env/browser/app.js'));
  assert.ok(classicBefore.indexOf('env/browser/module-ready.js') < classicBefore.length);
  assert.match(read('env/browser/modules.mjs'), /import '\.\/global-relief\.mjs'/);
  assert.match(read('env/browser/global-relief.mjs'), /createViewInterestSampler:\s*createSurfaceInterestSampler/);
  assert.match(read('env/browser/app.js'), /EngineGlobalRelief\.createViewInterestSampler\(/);
  assert.ok(
    read('env/browser/app.js').indexOf('EngineGlobalRelief.createViewInterestSampler')
      < read('env/browser/app.js').indexOf('EngineBrowserModules.wait'),
    'Rocket createSceneScope touches EngineGlobalRelief before the module wait latch',
  );
});

test('production assembly emits prelude, character module, then app', () => {
  const html = read('index.html');
  const { classicBefore, classicAfter, modules } = extractScripts(html);
  assert.ok(classicBefore.length > 0);
  assert.ok(classicAfter.length > 0);
  assert.equal(modules.length, 1);

  const produced = buildHtml(html, {
    cssHref: 'styles.deadbeef01.css',
    preludeSrc: 'prelude.aaaaaaaaaa.js',
    appSrc: 'app.bbbbbbbbbb.js',
    characterSrc: 'character.cccccccccc.js',
  });

  const scriptTags = [...produced.matchAll(/<script\b([^>]*?)\s*>/gi)].map((match) => match[1]);
  const scriptSrcs = scriptTags.map((attrs) => {
    const src = attrs.match(/\bsrc=["']([^"']+)["']/i);
    return { attrs, src: src?.[1] };
  });
  assert.deepEqual(scriptSrcs.map((entry) => entry.src), [
    'prelude.aaaaaaaaaa.js',
    'character.cccccccccc.js',
    'app.bbbbbbbbbb.js',
  ]);
  assert.match(scriptSrcs[0].attrs, /\bdefer\b/);
  assert.match(scriptSrcs[1].attrs, /\btype=["']module["']/);
  assert.match(scriptSrcs[2].attrs, /\bdefer\b/);
  assert.doesNotMatch(produced, /<script src="app\.[^"]+" defer><\/script>\s*<script type="module"/);
});

test('packaged evaluation order requires facade before createViewInterestSampler', () => {
  const context = vm.createContext({ window: {}, setTimeout, clearTimeout });
  vm.runInContext(read('env/browser/module-ready.js'), context);

  assert.throws(() => {
    vm.runInContext(
      `window.EngineGlobalRelief.createViewInterestSampler({ sample() { return null; } });`,
      context,
    );
  }, /Cannot read properties of undefined/);

  vm.runInContext(
    `window.EngineGlobalRelief = Object.freeze({
      createViewInterestSampler(options) { return { kind: 'sampler', sample: options.sample }; }
    });
    window.EngineBrowserModules.ready();`,
    context,
  );
  const sampler = vm.runInContext(
    `window.EngineGlobalRelief.createViewInterestSampler({ sample() { return 1; } })`,
    context,
  );
  assert.equal(sampler.kind, 'sampler');
  assert.equal(sampler.sample(), 1);
});

test('split classic IIFEs keep cross-boundary APIs on window, not bare shared scope', () => {
  const build = read('tools/build.mjs');
  assert.match(build, /format:\s*'iife'/);
  assert.match(build, /renameGlobals:\s*false/);
  assert.match(build, /banner:\s*'\/\* project-air-prelude \*\//);
  assert.match(build, /banner:\s*'\/\* project-air \*\//);

  const { classicBefore, classicAfter } = extractScripts(read('index.html'));
  assert.ok(classicBefore.includes('env/browser/module-ready.js'));
  assert.ok(classicAfter.includes('env/browser/app.js'));
  assert.ok(classicAfter.includes('env/browser/presenter.js'));

  // Prelude IIFE publishes the module latch; app IIFE consumes window APIs only.
  assert.match(read('env/browser/module-ready.js'), /window\.EngineBrowserModules\s*=/);
  assert.match(read('env/browser/presenter.js'), /window\.EngineFramePerf\s*=/);
  assert.match(read('env/browser/app.js'), /window\.EngineGlobalRelief\.createViewInterestSampler/);
  assert.match(read('env/browser/app.js'), /window\.EngineFramePerf/);
  assert.doesNotMatch(
    read('env/browser/app.js'),
    /(?<!window\.)EngineBrowserModules\.(?:wait|ready)/,
  );
});
