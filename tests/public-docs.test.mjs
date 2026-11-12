import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { renderPublicDocs } from '../tools/build-public-docs.mjs';
import { validateRequest } from '../tools/air-agents.mjs';
import { publicDocsImpact } from '../tools/check-public-docs.mjs';
const root = fileURLToPath(new URL('..', import.meta.url));

test('manual renders accessible anchors and validates actual source references', async () => {
  const result = await renderPublicDocs('# Engine\n## Light {#light}\nUse `shadowMethod` and [renderer](rhi/webgpu.js).\n- One\n- Two\n', { root, revision: 'abc123' });
  const page = new JSDOM(result.html).window.document;
  assert.ok(page.querySelector('nav[aria-label="Механизмы"] a[href="#light"]'));
  assert.ok(page.querySelector('h2#light'));
  assert.equal(page.querySelectorAll('ul li').length, 2);
  assert.match(page.querySelector('main a').href, /\/blob\/abc123\/rhi\/webgpu.js$/);
  assert.deepEqual(result.sources, ['rhi/webgpu.js']);
  assert.equal(page.querySelectorAll('script,canvas').length, 0);
});

test('manual escapes HTML and rejects executable or escaping source URLs', async () => {
  const page = await renderPublicDocs('# <script>bad</script>\n## Safe {#safe}\n<img src=x onerror=bad>\n', { root });
  assert.doesNotMatch(page.html, /<script>|<img/);
  for (const href of ['javascript:alert', '../private', '/private', 'https://user:secret@example.com/'])
    await assert.rejects(renderPublicDocs(`# Manual\n## Safe {#safe}\n[x](${href})`, { root }));
  await assert.rejects(renderPublicDocs('# Manual\n## Missing {#missing}\n[x](missing/source.mjs)', { root }));
  await assert.rejects(renderPublicDocs('# Manual\n## A {#same}\n## B {#same}', { root }));
  await assert.rejects(renderPublicDocs('# Manual\n## No anchor', { root }));
  await assert.rejects(renderPublicDocs('# Manual\n## Collision {#content}', { root }));
  await assert.rejects(renderPublicDocs('# Manual\n## Safe {#safe}\n[x](#missing)', { root }));
});

test('docs specialist is bounded to explicit public files', () => {
  const task = validateRequest({ key: 'docs-batch', role: 'air_docs', mode: 'edit',
    task: 'Document verified settings', allowedFiles: ['website/docs/mechanisms.md'] });
  assert.equal(task.role, 'air_docs'); assert.deepEqual(task.allowedFiles, ['website/docs/mechanisms.md']);
});

test('normal build and both landing navigation variants include the manual', async () => {
  const html = await readFile(new URL('../website/index.html', import.meta.url), 'utf8');
  assert.equal((html.match(/href="\/docs\/"/g) || []).length, 2);
  const build = await readFile(new URL('../tools/build.mjs', import.meta.url), 'utf8');
  assert.match(build, /await buildPublicDocs\(\{ root, destination: dist, revision: provenance.revision,/);
});

test('runtime changes require a co-committed manual, tooling-only changes do not', () => {
  for (const path of ['shaders/webgpu/x.js', 'engine/water/x.mjs', 'native/src/lib.rs', 'platform/ios/main.m', 'index.html']) {
    assert.equal(publicDocsImpact([path]).passed, false);
    assert.equal(publicDocsImpact([path, 'website/docs/mechanisms.md']).passed, true);
  }
  assert.equal(publicDocsImpact(['tools/probe.mjs', 'tests/probe.test.mjs']).passed, true);
});

test('published manual source links and explicitly named controls exist', async () => {
  const markdown = await readFile(new URL('../website/docs/mechanisms.md', import.meta.url), 'utf8');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const weather = await readFile(new URL('../engine/water/weather-controls.js', import.meta.url), 'utf8');
  const document = new JSDOM(html).window.document;
  const missing = [];
  for (const [, id] of markdown.matchAll(/`#([A-Za-z][A-Za-z0-9]*)`/g))
    if (!document.getElementById(id) && !weather.includes(`id: '${id}'`)) missing.push(id);
  assert.deepEqual(missing, [], 'Unknown documented controls');
  const result = await renderPublicDocs(markdown, { root, revision: 'test' });
  assert.equal(result.sections.length, 12);
  assert.ok(result.sources.length >= 15);
});
