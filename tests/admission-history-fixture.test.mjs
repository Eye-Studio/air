import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { build, transform } from 'esbuild';
import { stageAdmissionHistoryQa } from '../tools/stage-admission-history-qa.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

test('recovery fixture stages exact production sources exclusively without changing host entrypoints', async () => {
  const temp = await realpath(await mkdtemp(path.join(tmpdir(), 'air-admission-history-')));
  const host = path.join(temp, 'dist');
  const destination = path.join(host, 'tests', 'admission-history-qa-test');
  try {
    await mkdir(host);
    const sentinel = Buffer.from('existing same-host entrypoint\n');
    await writeFile(path.join(host, 'index.html'), sentinel);
    const receipt = await stageAdmissionHistoryQa(destination, { hostDist: host });
    const names = ['admission-history-gpu.mjs', 'index.html', 'receipt.json'];
    const originals = await Promise.all(names.map(name => readFile(path.join(destination, name))));
    assert.equal(sha256(originals[0]), receipt.bundleSha256);
    assert.equal(originals[0].byteLength, receipt.bundleBytes);
    for (const input of ['tests/admission-history-gpu.mjs', 'rhi/character-skin-pose.mjs',
      'rhi/water-frame-admission-pass.mjs', 'shaders/webgpu/post.js']) {
      assert.ok(receipt.inputs.includes(input), `Missing production source: ${input}`);
    }
    for (const input of receipt.inputs) {
      assert.equal(receipt.inputSha256[input], sha256(await readFile(path.resolve(root, input))), input);
    }
    const rebuilt = await build({ absWorkingDir: root, entryPoints: ['tests/admission-history-gpu.mjs'],
      bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022',
      outfile: 'admission-history-gpu.mjs', metafile: true, logLevel: 'silent' });
    assert.deepEqual(originals[0], Buffer.from(rebuilt.outputFiles[0].contents));
    assert.deepEqual(receipt.inputs, Object.keys(rebuilt.metafile.inputs));
    assert.equal(receipt.runtime, 'NOT RUN');
    assert.equal(receipt.entrypoint, 'untouched');
    assert.deepEqual(JSON.parse(originals[2]), receipt);
    assert.deepEqual(await readFile(path.join(host, 'index.html')), sentinel);
    assert.deepEqual(originals[1], await readFile(path.join(root, 'tests/admission-history-gpu.html')));
    await assert.rejects(stageAdmissionHistoryQa(destination, { hostDist: host }), { code: 'EEXIST' });
    for (let i = 0; i < names.length; i++) {
      assert.deepEqual(await readFile(path.join(destination, names[i])), originals[i]);
    }
    for (const invalid of [path.join(temp, 'admission-history-qa-outside'),
      path.join(host, 'tests', 'wrong-prefix'), path.join(destination, 'admission-history-qa-nested'),
      'admission-history-qa-relative']) {
      await assert.rejects(stageAdmissionHistoryQa(invalid, { hostDist: host }), /NEW absolute/);
    }
    await assert.rejects(stageAdmissionHistoryQa(destination, { hostDist: 'relative' }), /Absolute existing/);
    await assert.rejects(stageAdmissionHistoryQa(destination, { hostDist: path.join(temp, 'missing') }), { code: 'ENOENT' });

    const escapeHost = path.join(temp, 'escape-host'), outside = path.join(temp, 'outside');
    await mkdir(escapeHost); await mkdir(outside);
    await symlink(outside, path.join(escapeHost, 'tests'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(stageAdmissionHistoryQa(path.join(escapeHost, 'tests', 'admission-history-qa-escape'),
      { hostDist: escapeHost }), /Staging parent escapes/);

    const html = originals[1].toString();
    assert.match(html, /<button id="run">Run recovery GPU checks<\/button>/);
    const downloadLink = html.match(/<a\b[^>]*id="download"[^>]*>Download report<\/a>/g);
    assert.equal(downloadLink?.length, 1);
    assert.match(downloadLink[0], /\bdownload="admission-history-gpu\.json"/);
    assert.match(downloadLink[0], /\shidden(?:\s|>)/);
    assert.doesNotMatch(downloadLink[0], /\b(?:href|on\w+)\s*=/i,
      'The initial report link has no target or automatic event handlers');
    assert.match(html, /"state":"idle"/);
    assert.equal((html.match(/<script\b/g) || []).length, 1);
    assert.match(html, /<script type="module" src="\.\/admission-history-gpu\.mjs"><\/script>/);

    // VM execution observes module initialization only, never invokes the GPU fixture.
    const listeners = [];
    const output = { textContent: 'idle' };
    const button = { addEventListener: (...args) => listeners.push(args) };
    let downloadClicks = 0;
    const download = { hidden: true, click() { downloadClicks++; } };
    const context = { document: { querySelector: selector => {
      assert.ok(['#run', '#report', '#download'].includes(selector), selector);
      return selector === '#run' ? button : selector === '#report' ? output : download;
    } } };
    context.window = context;
    let forbiddenAccesses = 0;
    for (const name of ['navigator', 'GPUBufferUsage', 'GPUTextureUsage', 'GPUMapMode', 'GPUShaderStage',
      'setTimeout', 'setInterval', 'requestAnimationFrame']) {
      Object.defineProperty(context, name, { get() {
        forbiddenAccesses++;
        throw Error(`${name} access during page load`);
      } });
    }
    const script = await transform(originals[0].toString(), { format: 'iife', globalName: 'fixture', target: 'es2022' });
    runInNewContext(script.code, context, { timeout: 1000 });
    assert.equal(typeof context.fixture.runAdmissionHistoryRecovery, 'function');
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0][0], 'click');
    assert.equal(typeof listeners[0][1], 'function');
    assert.equal(output.textContent, 'idle');
    assert.equal(download.hidden, true);
    assert.equal(download.href, undefined);
    assert.equal(downloadClicks, 0, 'The report download requires an explicit user action');
    assert.equal(forbiddenAccesses, 0, 'No GPU access or automatic scheduling during module initialization');
  } finally {
    assert.equal(path.dirname(temp), await realpath(tmpdir()));
    assert.ok(path.basename(temp).startsWith('air-admission-history-'));
    await rm(temp, { recursive: true, force: true });
  }
});

test('SOURCE CONTRACT ONLY: actual RHI finish prepares every post UBO before post dispatch and composition', async () => {
  const source = await readFile(path.join(root, 'rhi/webgpu.js'), 'utf8');
  const start = source.indexOf('      endFrame() {');
  const finish = source.slice(start, source.indexOf('device.queue.submit([encoder.finish()])', start));
  assert.ok(start >= 0 && finish.length > 0);
  assert.match(source, /const postUniformBuffers = Array\.from\([\s\S]*?usage: GPUBufferUsage\.UNIFORM \| GPUBufferUsage\.COPY_DST \| GPUBufferUsage\.COPY_SRC \| GPUBufferUsage\.STORAGE/,
    'Post UBOs support the generated-word copy');
  assert.match(finish, /frameAdmission\.begin\(encoder,\s*\{postUniformBuffer:postUniformBuffers\[0\]\}\)/,
    'Begin snapshots the shared real/generated value from post UBO zero');
  const prepareLoop = /for \(let i = 0; i < views\.length; i\+\+\) \{[\s\S]*?device\.queue\.writeBuffer\(postUniformBuffers\[i\], 0, postUniformData\);\s*if \(frameAdmission\) frameAdmission\.preparePost\(encoder, postUniformBuffers\[i\]\);\s*\}/.exec(finish);
  assert.ok(prepareLoop, 'Every active view UBO is uploaded then prepared in the same loop');
  const preparedEnd = prepareLoop.index + prepareLoop[0].length;
  const dispatch = finish.indexOf('computePass.setPipeline(postPipeline)');
  const compose = finish.indexOf('frameAdmission.compose(encoder, admittedViews, tw, th)');
  assert.ok(preparedEnd < dispatch && dispatch < compose, 'All prepares precede actual post dispatch and composition');
  assert.match(finish.slice(preparedEnd, compose), /for \(let i = 0; i < views\.length; i\+\+\) \{[\s\S]*?setBindGroup\(0, targets\.state\.postBindGroups\[i\]\);\s*computePass\.dispatchWorkgroups\(postX, postY\)/);
});
