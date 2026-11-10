import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createBuildInfo, readBuildRevision, UI_ASSET_LIMITS, readUIAssetManifest } from '../tools/build-info.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = {
  revision: 'a'.repeat(40), dirty: true, builtAt: '2026-10-03T12:00:00.000Z',
  app: 'app.0123456789.js', character: 'character.0123456789.js', css: 'styles.0123456789.css',
};

function deployPathTriggers(workflow) {
  const text = workflow.replaceAll('\r\n', '\n');
  const pathBlock = text.split('    paths:\n')[1]?.split('  workflow_dispatch:')[0];
  assert.ok(pathBlock, 'push must filter production build inputs');
  const patterns = [...pathBlock.matchAll(/^\s+- '([^']+)'/gm)].map(match => match[1]);
  const matches = (path, pattern) => pattern.endsWith('/**')
    ? path === pattern.slice(0, -3) || path.startsWith(pattern.slice(0, -2))
    : path === pattern;
  const triggers = path => patterns.reduce((included, pattern) => pattern.startsWith('!')
    ? (matches(path, pattern.slice(1)) ? false : included)
    : included || matches(path, pattern), false);
  return { patterns, triggers };
}

function localImportSpecs(source) {
  const specs = [];
  for (const match of source.matchAll(/(?:import|export)\s+(?:[^'"\n]+?\s+from\s+)?['"](\.[^'"]+)['"]/g)) {
    specs.push(match[1]);
  }
  for (const match of source.matchAll(/import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    specs.push(match[1]);
  }
  for (const match of source.matchAll(/new URL\(['"](\.[^'"]+\.m?js)['"],\s*import\.meta\.url\)/g)) {
    specs.push(match[1]);
  }
  return specs;
}

function toolImportClosure(entryPaths) {
  const files = new Set();
  const queue = entryPaths.map(path => resolve(root, path));
  while (queue.length) {
    const abs = queue.pop();
    const rel = relative(root, abs).replaceAll('\\', '/');
    if (files.has(rel) || !rel.startsWith('tools/')) continue;
    files.add(rel);
    const source = readFileSync(abs, 'utf8');
    for (const spec of localImportSpecs(source)) {
      queue.push(resolve(dirname(abs), spec));
    }
  }
  return files;
}

test('build manifest distinguishes dirty local builds and immutable bundle identities', () => {
  const info = createBuildInfo(fixture);
  assert.equal(info.dirty, true);
  assert.equal(info.revision, fixture.revision);
  assert.equal(info.bundles.app, fixture.app);
  for (const patch of [{ revision: 'unknown' }, { dirty: 'false' }, { builtAt: 'bad' }, { app: 'app.js' }]) {
    assert.throws(() => createBuildInfo({ ...fixture, ...patch }));
  }
});

test('optional photo worker manifest accepts only one immutable local bundle',()=>{
  const workers={planetDetail:'planet-detail-worker.0123456789.js'};
  assert.deepEqual(createBuildInfo({...fixture,workers}).workers,workers);
  for(const bad of [null,[],{}, {...workers,extra:workers.planetDetail},
    {planetDetail:'/evil.js'},{planetDetail:'../planet-detail-worker.0123456789.js'},
    {planetDetail:'https://other.example/a.js'},{planetDetail:'planet-detail-worker.js'}])
    assert.throws(()=>createBuildInfo({...fixture,workers:bad}),/worker manifest/);
});

test('legacy schema1 stays unchanged; dual-entrypoint build info requires the complete UI manifest', () => {
  const legacy = createBuildInfo(fixture);
  assert.equal(legacy.schemaVersion,1);
  assert.equal(Object.hasOwn(legacy,'uiAssets'),false);
  const landing = {script:'landing.0123456789.js',css:'landing.0123456789.css'};
  assert.throws(()=>createBuildInfo({...fixture,landing}),/UI asset/);
  const uiAssets = Object.fromEntries(Object.keys(UI_ASSET_LIMITS).map(path=>[path,{sha256:'a'.repeat(64),bytes:42}]));
  const info = createBuildInfo({...fixture,landing,uiAssets});
  assert.deepEqual(info.uiAssets,uiAssets);
  assert.deepEqual(info.entrypoints,{landing:'/',game:'/ground/'});
  uiAssets['assets/ui/ground/inter.ttf'].bytes=43;
  assert.equal(info.uiAssets['assets/ui/ground/inter.ttf'].bytes,42,'manifest owns copied metadata');
});

test('packaged UI manifest hashes actual bytes and rejects missing, empty and oversized files', async () => {
  const directory = await mkdtemp(join(tmpdir(),'air-ui-assets-'));
  try {
    await assert.rejects(readUIAssetManifest(directory),/ENOENT/);
    const expected = {};
    for(const path of Object.keys(UI_ASSET_LIMITS)) {
      const file = join(directory,path), bytes = Buffer.from('packaged '+path);
      await mkdir(dirname(file),{recursive:true});
      await writeFile(file,bytes);
      expected[path]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
    }
    assert.deepEqual(await readUIAssetManifest(directory),expected);
    const path = Object.keys(UI_ASSET_LIMITS)[0], file = join(directory,path);
    await writeFile(file,'changed package');
    const changed = await readUIAssetManifest(directory);
    assert.notEqual(changed[path].sha256,expected[path].sha256);
    assert.equal(changed[path].bytes,Buffer.byteLength('changed package'));
    await truncate(file,0);
    await assert.rejects(readUIAssetManifest(directory),/packaged UI asset size\/type/);
    await truncate(file,UI_ASSET_LIMITS[path]+1);
    await assert.rejects(readUIAssetManifest(directory),/packaged UI asset size\/type/);
    const build=readFileSync(join(root,'tools/build.mjs'),'utf8');
    assert.match(build,/uiAssets: await readUIAssetManifest\(dist\)/);
    assert.ok(build.indexOf('await copyIfExists(from, to')<build.indexOf('uiAssets: await readUIAssetManifest(dist)'));
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test('Docker provenance works without a Git checkout', () => {
  assert.deepEqual(readBuildRevision('/does-not-exist', { AIR_BUILD_REVISION: fixture.revision }), {
    revision: fixture.revision, dirty: false,
  });
});

test('deployment passes and checks the exact build revision before success notification', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  assert.match(workflow, /--build-arg AIR_BUILD_REVISION=\$\{\{ github.sha \}\}/);
  const verification = workflow.indexOf("grep -F '\"revision\":");
  assert.ok(verification > 0);
  assert.ok(verification < workflow.indexOf('- name: Notify Telegram (deployed)'));
});

test('only content-hashed bundles have immutable caching', () => {
  const config = readFileSync(new URL('../deploy/nginx.conf', import.meta.url), 'utf8');
  assert.equal((config.match(/max-age=31536000/g) || []).length, 1);
  assert.match(config, /location = \/build-info\.json \{\s+add_header Cache-Control "no-store"/);
  assert.ok(config.includes('\\.[0-9a-f]{10}\\.(?:js|css)$'));
});

test('public HTTPS bundle verification gates the successful deployment notification', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  const start = workflow.indexOf('- name: Verify public HTTPS release');
  const success = workflow.indexOf('- name: Notify Telegram (deployed)');
  assert.ok(start > workflow.indexOf('- name: Deploy via SSH'));
  assert.ok(start < success);
  const gate = workflow.slice(start, success);
  assert.match(gate, /EXPECTED_REVISION: \$\{\{ needs\.build-push\.outputs\.tag \}\}/);
  assert.ok(gate.includes('node tools/verify-web-release.mjs "https://${PUBLIC_DOMAIN}/" "$EXPECTED_REVISION"'));
  assert.ok(gate.includes('exit 1'));
  assert.doesNotMatch(gate, /continue-on-error|NODE_TLS_REJECT_UNAUTHORIZED|\|\| true/);
  assert.ok(workflow.indexOf('npm ci --ignore-scripts') < start);
});

test('automatic deployment covers production Docker inputs and build-tool closure, not probe/agent tools', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  const { patterns, triggers } = deployPathTriggers(workflow);
  assert.equal(patterns.includes('tools/**'), false, 'tools/** would deploy probes/agents');

  const docker = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  const dataDocker = readFileSync(new URL('../Dockerfile.world-data', import.meta.url), 'utf8');
  for (const line of `${docker}\n${dataDocker}`.split(/\r?\n/)) {
    if (!line.startsWith('COPY ') || line.startsWith('COPY --from=')) continue;
    for (const source of line.split(/\s+/).slice(1, -1)) {
      // Docker COPY tools is build-context convenience; only the import closure is a release input.
      if (source === 'tools' || source === './tools') continue;
      assert.ok(triggers(source), `Docker input ${source} must trigger deployment`);
    }
  }

  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const buildEntry = pkg.scripts?.build?.match(/(?:^|\s)node\s+(\S+)/)?.[1];
  assert.ok(buildEntry?.startsWith('tools/'), 'package.json build must invoke a tools entry');
  assert.match(workflow, /node tools\/verify-web-release\.mjs/);
  const dockerEntries = Array.from(docker.matchAll(/^RUN node (tools\/[^\s]+\.mjs)(?:\s|$)/gm), match => match[1]);
  dockerEntries.push(...Array.from(dataDocker.matchAll(/^CMD \["node",\s*"(tools\/[^"]+\.mjs)"\]/gm), match => match[1]));
  assert.ok(dockerEntries.includes('tools/world-data-server.mjs'), 'world service entry must be part of the production closure');
  assert.ok(dockerEntries.includes('tools/prepare-etopo-release.mjs'), 'geographic preparation is a production build entry');
  const workflowEntries = Array.from(workflow.matchAll(/\bnode (tools\/[^\s]+\.mjs)(?:\s|$)/gm), match => match[1]);
  assert.ok(workflowEntries.includes('tools/verify-etopo-release.mjs'));
  const closure = toolImportClosure([buildEntry, ...workflowEntries, ...dockerEntries]);
  assert.ok(closure.size >= 2, 'expected a non-trivial production tool closure');
  for (const path of closure) assert.ok(triggers(path), path);

  const toolFiles = readdirSync(join(root, 'tools'), { withFileTypes: true })
    .flatMap(entry => entry.isFile() ? [`tools/${entry.name}`] : []);
  const nonReleaseTools = toolFiles.filter(path => !closure.has(path));
  assert.ok(nonReleaseTools.length > 0, 'expected probe/agent/dev tools outside the closure');
  for (const path of nonReleaseTools) assert.equal(triggers(path), false, path);

  for (const path of ['.dockerignore', 'deploy/nginx.conf', '.github/workflows/deploy.yml',
    'engine/game/lake-scene.js', 'env/browser/app.js', 'rhi/webgpu.js',
    'shaders/compute/liquid-geometric-field.wgsl', 'assets/world/terrain/ATTRIBUTION.txt',
    'physics_wasm/src/lib.rs']) {
    assert.ok(triggers(path), path);
  }
  for (const path of ['docs/agent-status.md', 'skills/air-water/SKILL.md',
    'tests/water-geometric-indexed.test.mjs', 'native/src/main.rs',
    'native/tools/liquid-geometric-probe.mjs', 'tools/agent-requests/job.json']) {
    assert.equal(triggers(path), false, path);
  }
});
