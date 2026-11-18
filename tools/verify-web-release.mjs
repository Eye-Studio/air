import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { createBuildInfo } from './build-info.mjs';

const MAX_MANIFEST = 16 * 1024;
const MAX_HTML = 2 * 1024 * 1024;
const MAX_BUNDLE = 32 * 1024 * 1024;

async function getBytes(url, limit, fetcher, javascript = false) {
  const response = await fetcher(url, {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${url.pathname}: HTTP ${response.status}`);
  }
  if (javascript && !['application/javascript', 'text/javascript'].includes(
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase())) {
    await response.body?.cancel();
    throw new Error(`${url.pathname}: worker JavaScript MIME required`);
  }
  const length = Number(response.headers.get('content-length'));
  if (length > limit) {
    await response.body?.cancel();
    throw new Error(`${url.pathname}: response too large`);
  }
  if (!response.body) throw new Error(`${url.pathname}: empty response body`);
  const reader = response.body.getReader();
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error(`${url.pathname}: response too large`);
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, size);
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

export async function verifyWebRelease(address, expectedRevision, { fetcher = fetch } = {}) {
  const base = new URL(address);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('Supply an HTTPS deployment URL without credentials, query or fragment');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  if (!/^[0-9a-f]{40}$/i.test(expectedRevision)) throw new Error('Expected revision must be a full Git SHA');
  const manifest = JSON.parse((await getBytes(new URL('build-info.json', base), MAX_MANIFEST, fetcher)).toString('utf8'));
  if (manifest.schemaVersion !== 1) throw new Error('Unsupported build-info schema');
  // Optional bundles.prelude stays schemaVersion 1: omit for legacy packages;
  // when emitted, createBuildInfo validates the name and checkPage authenticates
  // it on the game entrypoint like app/character/css (not the landing page).
  const validated = createBuildInfo({
    revision: manifest.revision, dirty: manifest.dirty, builtAt: manifest.builtAt,
    app: manifest.bundles?.app, character: manifest.bundles?.character, css: manifest.bundles?.css,
    prelude: manifest.bundles?.prelude,
    landing: manifest.landing,
    uiAssets: manifest.uiAssets,
    workers: manifest.workers,
  });
  if (validated.landing && (manifest.entrypoints?.landing !== '/' || manifest.entrypoints?.game !== '/ground/')) {
    throw new Error('Invalid landing/game entrypoints');
  }
  if (manifest.dirty !== false) throw new Error('Stand serves an uncommitted local build');
  if (manifest.revision.toLowerCase() !== expectedRevision.toLowerCase()) {
    throw new Error(`Stale revision: expected ${expectedRevision}, received ${manifest.revision}`);
  }
  const checked = [];
  async function checkPage(pageUrl, bundles, landingPage = false) {
  const html = (await getBytes(pageUrl, MAX_HTML, fetcher)).toString('utf8');
  // The production page has no noscript content; reject it rather than using
  // jsdom's disabled-scripting parse mode to infer a WebGPU browser's resources.
  if (/<noscript\b/i.test(html)) throw new Error('HTML does not reference an unambiguous scripting-enabled release');
  // Parse browser URL/HTML semantics without executing scripts or loading resources.
  const dom = new JSDOM(html, { url: pageUrl.href, runScripts: 'outside-only' });
  let scriptRefs, styleRefs;
  try {
    const document = dom.window.document;
    if (validated.landing && !landingPage) {
      const bases = [...document.querySelectorAll('base[href]')];
      if (bases.length !== 1 || bases[0].getAttribute('href') !== '/') {
        throw new Error('GROUND must have exactly one root asset base');
      }
    }
    if (landingPage) {
      if (document.querySelector('#glcanvas') || ![...document.querySelectorAll('a[href]')]
        .some(link => link.href === new URL('ground/', base).href)) {
        throw new Error('Landing must link to GROUND without mounting the game');
      }
    }
    scriptRefs = [...document.querySelectorAll('script[src]')]
      .filter(script => !script.closest('noscript') && !script.hasAttribute('nomodule') &&
        ['', 'module', 'text/javascript', 'application/javascript'].includes(script.type.trim().toLowerCase()))
      .map(script => script.src);
    styleRefs = [...document.querySelectorAll('link[href]')]
      .filter(link => !link.closest('noscript') && link.relList.contains('stylesheet') && !link.disabled)
      .map(link => link.href);
    if (landingPage && (scriptRefs.length !== 1 || styleRefs.length !== 1)) {
      throw new Error('Landing must reference only its own script and stylesheet');
    }
  } finally { dom.window.close(); }
  for (const [kind, name] of Object.entries(bundles)) {
    const url = new URL(name, base);
    const references = kind === 'css' ? styleRefs : scriptRefs;
    if (!references.some(ref => ref && new URL(ref, base).href === url.href)) {
      throw new Error(`HTML does not reference declared ${kind} bundle ${name}`);
    }
    const bytes = await getBytes(url, MAX_BUNDLE, fetcher);
    const actual = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
    if (name.split('.')[1] !== actual) throw new Error(`Bundle content mismatch: ${name}`);
    checked.push({ name, bytes: bytes.length });
  }
  }
  if (validated.landing) {
    await checkPage(base, validated.landing, true);
    await checkPage(new URL('ground/', base), validated.bundles);
  } else {
    await checkPage(base, validated.bundles);
  }
  const assets = [];
  for (const name of Object.values(validated.workers ?? {})) {
    const bytes = await getBytes(new URL('/' + name, base), MAX_BUNDLE, fetcher, true);
    if (createHash('sha256').update(bytes).digest('hex').slice(0, 10) !== name.split('.')[1]) {
      throw new Error(`Worker content mismatch: ${name}`);
    }
    checked.push({ name, bytes: bytes.length });
  }
  for (const [path, asset] of Object.entries(validated.uiAssets ?? {})) {
    // createBuildInfo validates the COMPLETE exact allowlist before any asset URL
    // is constructed. Asset URLs are root-relative, like the shipped HTML/CSS.
    const bytes = await getBytes(new URL('/' + path, base), asset.bytes, fetcher);
    if (bytes.length !== asset.bytes || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) {
      throw new Error(`UI asset content mismatch: ${path}`);
    }
    assets.push({ path, bytes: bytes.length, sha256: asset.sha256 });
  }
  return { address: base.href, revision: manifest.revision, builtAt: manifest.builtAt, bundles: checked,
    assets, scope: 'HTTPS revision, HTML references, bundle contents and declared UI assets; not GPU or visual acceptance' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyWebRelease(process.argv[2], process.argv[3]).then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
