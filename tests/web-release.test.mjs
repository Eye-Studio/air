import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyWebRelease } from '../tools/verify-web-release.mjs';

function fixture() {
  const files = new Map();
  const names = {};
  for (const [kind, text] of Object.entries({ app: 'app body', character: 'module body', css: 'style body' })) {
    const hash = createHash('sha256').update(text).digest('hex').slice(0, 10);
    const name = `${kind === 'css' ? 'styles' : kind}.${hash}.${kind === 'css' ? 'css' : 'js'}`;
    names[kind] = name; files.set(`/game/${name}`, text);
  }
  const manifest = { schemaVersion: 1, revision: 'a'.repeat(40), dirty: false,
    builtAt: '2026-10-03T12:00:00Z', bundles: names };
  files.set('/game/', `<script src="${names.app}"></script><script type="module" src="${names.character}"></script><link href="${names.css}" rel="stylesheet">`);
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url: url.href, options });
    const body = url.pathname.endsWith('build-info.json') ? JSON.stringify(manifest) : files.get(url.pathname);
    return new Response(body ?? 'missing', { status: body === undefined ? 404 : 200 });
  };
  return { manifest, names, files, calls, fetcher };
}

test('release verifies HTTPS manifest, HTML and exact delivered bundle hashes', async () => {
  const data = fixture();
  const result = await verifyWebRelease('https://stand.example/game', 'a'.repeat(40), data);
  assert.equal(result.bundles.length, 3);
  assert.equal(data.calls.length, 5);
  for (const { options } of data.calls) {
    assert.equal(options.redirect, 'error'); assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
  }
});

test('stale, dirty and malformed manifests fail before fetching runtime', async () => {
  for (const patch of [{ revision: 'b'.repeat(40) }, { dirty: true }, { schemaVersion: 2 }, { bundles: { app: '../escape' } }]) {
    const data = fixture(); Object.assign(data.manifest, patch);
    await assert.rejects(verifyWebRelease('https://stand.example/game/', 'a'.repeat(40), data));
    assert.equal(data.calls.length, 1);
  }
});

test('cached HTML, missing files and altered bundle contents cannot pass', async () => {
  for (const mutation of [
    data => data.files.set('/game/', '<script src="old.js"></script>'),
    data => data.files.delete(`/game/${data.names.character}`),
    data => data.files.set(`/game/${data.names.app}`, 'stale app body'),
  ]) {
    const data = fixture(); mutation(data);
    await assert.rejects(verifyWebRelease('https://stand.example/game/', 'a'.repeat(40), data));
  }
});

test('insecure or ambiguous URLs, invalid revision and oversized responses reject', async () => {
  for (const address of ['http://stand.example/', 'https://user:password@stand.example/', 'https://stand.example/?q=1', 'https://stand.example/#part']) {
    await assert.rejects(verifyWebRelease(address, 'a'.repeat(40)), /HTTPS deployment URL/);
  }
  await assert.rejects(verifyWebRelease('https://stand.example/', 'main'), /full Git SHA/);
  await assert.rejects(verifyWebRelease('https://stand.example/', 'a'.repeat(40), {
    fetcher: async () => new Response('x'.repeat(16385)),
  }), /too large/);
});

test('inert tags and foreign HTML base cannot identify executable bundles', async () => {
  for (const wrap of [
    html => `<!-- ${html} --><script src="old.js"></script>`,
    html => html.replaceAll('src=', 'data-src='),
    html => `<base href="https://other.example/">${html}`,
    html => `<template>${html}</template>`,
    html => `<noscript>${html}</noscript>`,
    html => html.replace('<script src=', '<script type="application/json" src='),
    html => html.replace('<script src=', '<script nomodule src='),
  ]) {
    const data = fixture(); data.files.set('/game/', wrap(data.files.get('/game/')));
    await assert.rejects(verifyWebRelease('https://stand.example/game/', 'a'.repeat(40), data), /HTML does not reference/, wrap.toString());
  }
});

test('nested fields cannot substitute for provenance or required bundle fields', async () => {
  const data = fixture();
  Object.assign(data.manifest, data.names); data.manifest.bundles = {};
  await assert.rejects(verifyWebRelease('https://stand.example/game/', 'a'.repeat(40), data), /bundle name/);
  const other = fixture(); other.manifest.builtAt = 'invalid';
  other.manifest.bundles.builtAt = '2026-10-03T12:00:00Z';
  await assert.rejects(verifyWebRelease('https://stand.example/game/', 'a'.repeat(40), other), /provenance/);
});

test('rejected status and declared oversized bodies are cancelled', async () => {
  for (const options of [{ status: 500 }, { headers: { 'content-length': '999999' } }]) {
    let cancelled = false;
    const body = new ReadableStream({ cancel() { cancelled = true; } });
    await assert.rejects(verifyWebRelease('https://stand.example/', 'a'.repeat(40), {
      fetcher: async () => new Response(body, options),
    }));
    assert.equal(cancelled, true);
  }
});
