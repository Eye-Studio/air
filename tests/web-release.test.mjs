import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyWebRelease } from '../tools/verify-web-release.mjs';
import { UI_ASSET_LIMITS } from '../tools/build-info.mjs';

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
    return new Response(body ?? 'missing', { status: body === undefined ? 404 : 200,
      ...(url.pathname.includes('planet-detail-worker.') ? {headers:{'content-type':'application/javascript'}} : {}) });
  };
  return { manifest, names, files, calls, fetcher };
}

function landingFixture() {
  const data = fixture();
  for (const [path, body] of [...data.files]) {
    if (path !== '/game/') data.files.set(path.replace('/game/', '/'), body);
  }
  data.files.set('/ground/', `<base href="/"><script src="${data.names.app}"></script><script type="module" src="${data.names.character}"></script><link href="${data.names.css}" rel="stylesheet">`);
  const landing = {};
  for (const [kind, body] of [['script', 'landing script'], ['css', 'landing style']]) {
    const hash = createHash('sha256').update(body).digest('hex').slice(0, 10);
    landing[kind] = `landing.${hash}.${kind === 'css' ? 'css' : 'js'}`;
    data.files.set(`/${landing[kind]}`, body);
  }
  data.manifest.landing = landing;
  data.manifest.entrypoints = { landing: '/', game: '/ground/' };
  data.manifest.uiAssets = Object.fromEntries(Object.keys(UI_ASSET_LIMITS).map(path => {
    const body = Buffer.from(`fixture bytes: ${path}`);
    data.files.set('/' + path, body);
    return [path, { bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }];
  }));
  data.files.set('/', `<a href="/ground/">GROUND</a><script type="module" src="/${landing.script}"></script><link rel="stylesheet" href="/${landing.css}">`);
  return data;
}

test('two-entrypoint release verifies both pages, five bundles and four required UI assets', async () => {
  const data = landingFixture();
  const result = await verifyWebRelease('https://stand.example/', 'a'.repeat(40), data);
  assert.equal(result.bundles.length, 5);
  assert.equal(result.assets.length, 4);
  assert.equal(data.calls.length, 12);
  assert.deepEqual(result.assets.map(asset=>asset.path),Object.keys(UI_ASSET_LIMITS));
});

/** Attach emitted optional bundles.prelude to a fixture (game HTML + bytes). */
function withPrelude(data, { ground = false } = {}) {
  const body = 'prelude body';
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 10);
  const name = `prelude.${hash}.js`;
  data.names.prelude = name;
  data.manifest.bundles.prelude = name;
  if (ground) {
    data.files.set(`/${name}`, body);
    data.files.set('/ground/', data.files.get('/ground/').replace(
      `<script src="${data.names.app}"`,
      `<script src="${name}"></script><script src="${data.names.app}"`,
    ));
  } else {
    data.files.set(`/game/${name}`, body);
    data.files.set('/game/', data.files.get('/game/').replace(
      `<script src="${data.names.app}"`,
      `<script src="${name}"></script><script src="${data.names.app}"`,
    ));
  }
  return data;
}

test('emitted prelude authenticates on the game entrypoint like other hashed bundles', async () => {
  const single = withPrelude(fixture());
  const singleResult = await verifyWebRelease('https://stand.example/game', 'a'.repeat(40), single);
  assert.equal(singleResult.bundles.length, 4);
  assert.ok(singleResult.bundles.some(x => x.name === single.names.prelude));
  assert.equal(single.calls.length, 6);

  const dual = withPrelude(landingFixture(), { ground: true });
  const dualResult = await verifyWebRelease('https://stand.example/', 'a'.repeat(40), dual);
  assert.equal(dualResult.bundles.length, 6);
  assert.ok(dualResult.bundles.some(x => x.name === dual.names.prelude));
  assert.equal(dual.calls.length, 13);
  // Landing HTML must not be required to reference the game prelude.
  assert.equal(dual.files.get('/').includes(dual.names.prelude), false);
});

test('legacy manifests without prelude remain schema-compatible', async () => {
  const data = fixture();
  assert.equal(Object.hasOwn(data.manifest.bundles, 'prelude'), false);
  const result = await verifyWebRelease('https://stand.example/game/', 'a'.repeat(40), data);
  assert.equal(result.bundles.length, 3);
  assert.equal(result.bundles.some(x => x.name.startsWith('prelude.')), false);
});

test('emitted prelude rejects missing bytes, wrong HTML refs, stale content and bad names', async () => {
  for (const fault of ['missing', 'unreferenced', 'stale', 'bad-name']) {
    const data = withPrelude(fixture());
    if (fault === 'missing') data.files.delete(`/game/${data.names.prelude}`);
    if (fault === 'unreferenced') {
      data.files.set('/game/', `<script src="${data.names.app}"></script><script type="module" src="${data.names.character}"></script><link href="${data.names.css}" rel="stylesheet">`);
    }
    if (fault === 'stale') data.files.set(`/game/${data.names.prelude}`, 'stale prelude body');
    if (fault === 'bad-name') data.manifest.bundles.prelude = 'prelude.not-a-hash.js';
    await assert.rejects(
      verifyWebRelease('https://stand.example/game/', 'a'.repeat(40), data),
      fault === 'missing' ? /HTTP 404/
        : fault === 'unreferenced' ? /HTML does not reference declared prelude/
          : fault === 'stale' ? /Bundle content mismatch/
            : /prelude bundle/,
    );
    if (fault === 'bad-name') assert.equal(data.calls.length, 1);
  }
  const dual = withPrelude(landingFixture(), { ground: true });
  dual.files.set('/ground/', dual.files.get('/ground/').replace(dual.names.prelude, 'old-prelude.js'));
  await assert.rejects(verifyWebRelease('https://stand.example/', 'a'.repeat(40), dual),
    /HTML does not reference declared prelude/);
});

test('declared photo worker is fetched and authenticated, not inferred from HTML',async()=>{
  const data=landingFixture(),body='export const worker=1;';
  const hash=createHash('sha256').update(body).digest('hex').slice(0,10);
  const name=`planet-detail-worker.${hash}.js`;
  data.manifest.workers={planetDetail:name};data.files.set('/'+name,body);
  const result=await verifyWebRelease('https://stand.example/','a'.repeat(40),data);
  assert.ok(result.bundles.some(x=>x.name===name));
  const normal=data.fetcher;
  await assert.rejects(verifyWebRelease('https://stand.example/','a'.repeat(40),{fetcher:async(...args)=>{
    const response=await normal(...args);
    if(String(args[0]).endsWith(name))response.headers.set('content-type','text/plain');
    return response;
  }}),/worker JavaScript MIME required/);
  data.files.set('/'+name,'stale worker');
  await assert.rejects(verifyWebRelease('https://stand.example/','a'.repeat(40),data),/Worker content mismatch/);
  data.files.delete('/'+name);
  await assert.rejects(verifyWebRelease('https://stand.example/','a'.repeat(40),data),/HTTP 404/);
});

test('dual-entrypoint UI manifest rejects missing, extra, unsafe or invalid entries before fetching runtime', async () => {
  const first = Object.keys(UI_ASSET_LIMITS)[0];
  for (const mutate of [
    data => { delete data.manifest.uiAssets; },
    data => { data.manifest.uiAssets = null; },
    data => { data.manifest.uiAssets = []; },
    data => { delete data.manifest.uiAssets[first]; },
    ...['../private', '/assets/ui/ground/inter.ttf', 'https://evil.example/font.ttf',
      '//evil.example/font.ttf', 'assets/ui/ground/%2e%2e/inter.ttf',
      'assets/ui/ground/inter.ttf?x=1', 'assets\\ui\\ground\\inter.ttf'].map(path => data => {
        data.manifest.uiAssets[path] = data.manifest.uiAssets[first];
        delete data.manifest.uiAssets[first];
      }),
    ...[0,-1,1.5,'100',UI_ASSET_LIMITS[first]+1].map(bytes => data => { data.manifest.uiAssets[first].bytes = bytes; }),
    ...['bad','a'.repeat(63),['a'.repeat(64)]].map(sha256 => data => { data.manifest.uiAssets[first].sha256 = sha256; }),
  ]) {
    const data = landingFixture(); mutate(data);
    await assert.rejects(verifyWebRelease('https://stand.example/', 'a'.repeat(40), data), /UI asset/);
    assert.equal(data.calls.length,1,'only manifest fetched; unsafe asset never requested');
  }
});

test('required images and fonts fail release verification when missing, tampered or wrong-sized', async () => {
  for (const path of Object.keys(UI_ASSET_LIMITS)) for (const fault of ['missing','tampered','short','long']) {
    const data = landingFixture(), url = '/' + path, original = data.files.get(url);
    if(fault==='missing') data.files.delete(url);
    if(fault==='tampered') data.files.set(url,Buffer.alloc(original.length,120));
    if(fault==='short') data.files.set(url,original.subarray(1));
    if(fault==='long') data.files.set(url,Buffer.concat([original,Buffer.from('!')]));
    await assert.rejects(verifyWebRelease('https://stand.example/', 'a'.repeat(40), data), /HTTP 404|UI asset content mismatch|response too large/);
    const request = data.calls.find(call=>call.url.endsWith(url));
    assert.equal(request.options.redirect,'error');
    assert.equal(request.options.cache,'no-store');
  }
});

test('UI download rejects declared and streamed overflow without allocating real image blobs', async () => {
  for(const declared of [false,true]) {
    const data = landingFixture(), first = Object.keys(UI_ASSET_LIMITS)[0];
    let cancelled = false;
    const fetcher = async (url, options) => {
      if(url.pathname !== '/' + first) return data.fetcher(url, options);
      const size = data.manifest.uiAssets[first].bytes;
      const body = new ReadableStream({start(controller){controller.enqueue(new Uint8Array(size+1));},cancel(){cancelled=true;}});
      return new Response(body, {headers:declared?{'content-length':String(size+1)}:{}});
    };
    await assert.rejects(verifyWebRelease('https://stand.example/', 'a'.repeat(40), {fetcher}),/response too large/);
    assert.equal(cancelled,true);
  }
});

test('landing release rejects missing game links, wrong routes, renderer mounts and stale game bundles', async () => {
  for (const mutate of [
    data => data.files.set('/', data.files.get('/').replace('<a href="/ground/">GROUND</a>', '')),
    data => data.files.set('/', `<canvas id="glcanvas"></canvas>${data.files.get('/')}`),
    data => data.files.set('/', `<script src="/${data.names.app}"></script>${data.files.get('/')}`),
    data => { data.manifest.entrypoints.game = '/invalid/'; },
    data => data.files.set(`/ground/`, '<script src="old.js"></script>'),
    data => data.files.set(`/${data.manifest.landing.script}`, 'stale landing'),
    data => data.files.set(`/${data.names.app}`, 'stale game'),
  ]) {
    const data = landingFixture(); mutate(data);
    await assert.rejects(verifyWebRelease('https://stand.example/', 'a'.repeat(40), data));
  }
});

test('GROUND requires a root base even when bundle URLs are absolute', async () => {
  for (const base of ['', '<base href="/ground/">', '<base href="/"><base href="/">']) {
    const data = landingFixture();
    data.files.set('/ground/', base + '<script src="/' + data.names.app + '"></script><script type="module" src="/' + data.names.character + '"></script><link rel="stylesheet" href="/' + data.names.css + '">');
    await assert.rejects(verifyWebRelease('https://stand.example/', 'a'.repeat(40), data), /root asset base/);
  }
});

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
