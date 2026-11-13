import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runRhiQaCleanup } from '../tools/helpers/rhi-qa-cleanup.mjs';

test('successful cleanup awaits every step in order', async () => {
  const events = [];
  await runRhiQaCleanup([
    () => events.push('receipt'),
    async () => { events.push('fence-begin'); await Promise.resolve(); events.push('fence-end'); },
    () => events.push('texture-a'), () => events.push('texture-b'), () => events.push('device'),
  ]);
  assert.deepEqual(events, ['receipt', 'fence-begin', 'fence-end', 'texture-a', 'texture-b', 'device']);
});

test('primary rejection identity survives successful cleanup, including primitive/undefined throws', async () => {
  for (const original of [Error('render failed'), 'prep failed', undefined, null]) {
    let ran = 0, caught = false;
    try { await runRhiQaCleanup([() => { ran++; }], { error: original }); }
    catch (error) { caught = true; assert.strictEqual(error, original); }
    assert.equal(caught, true); assert.equal(ran, 1);
  }
});

test('primary, fence, texture, save and device failures aggregate without skipping resources', async () => {
  const primary = Error('pipeline failure'), fence = Error('fence failure'), destroy = Error('texture failure');
  const save = Error('save failure'), device = Error('device failure');
  let submittedWorkComplete = false, texturesDestroyed = 0;
  const events = [], receipts = [];
  let error;
  try {
    await runRhiQaCleanup([
      () => { events.push('early-receipt'); throw save; },
      () => { events.push('layer'); throw destroy; },
      () => { events.push('rhi'); },
      async () => { events.push('fence'); await Promise.reject(fence); submittedWorkComplete = true; },
      () => { events.push('texture-a'); throw destroy; },
      () => { events.push('texture-b'); texturesDestroyed++; },
      () => { events.push('cache-receipt'); receipts.push({ texturesDestroyed, submittedWorkComplete }); throw save; },
      () => { events.push('device'); throw device; },
    ], { error: primary });
  } catch (value) { error = value; }
  assert.ok(error instanceof AggregateError);
  assert.strictEqual(error.cause, primary);
  assert.deepEqual(error.errors, [primary, save, destroy, fence, destroy, save, device]);
  assert.deepEqual(events, ['early-receipt', 'layer', 'rhi', 'fence', 'texture-a', 'texture-b', 'cache-receipt', 'device']);
  assert.deepEqual(receipts, [{ texturesDestroyed: 1, submittedWorkComplete: false }]);
});

test('cleanup failures reject successful rendering and preserve original errors without wrappers when singular', async () => {
  const failure = Error('destroy failure'); let after = 0;
  await assert.rejects(runRhiQaCleanup([() => { throw failure; }, () => { after++; }]), error => error === failure);
  assert.equal(after, 1);
  await assert.rejects(runRhiQaCleanup([() => { throw failure; }, () => { throw 'save failure'; }]), error => {
    assert.deepEqual(error.errors, [failure, 'save failure']); return true;
  });
});

test('runner-style catch/finally preserves successful early returns and rejected preparation', async () => {
  const preparation = Error('prepare failed'), cleanup = Error('cleanup failed');
  async function run(render, tasks) {
    let primaryFailure = null;
    try { return await render(); }
    catch (error) { primaryFailure = { error }; }
    finally { await runRhiQaCleanup(tasks, primaryFailure); }
  }
  assert.equal(await run(async () => 'completed', [() => {}]), 'completed');
  await assert.rejects(run(async () => { throw preparation; }, [() => {}]), error => error === preparation);
  await assert.rejects(run(async () => { throw preparation; }, [() => { throw cleanup; }]), error => {
    assert.strictEqual(error.cause, preparation); assert.deepEqual(error.errors, [preparation, cleanup]); return true;
  });
});

test('runner captures primary error and independently schedules receipts, owners, textures and device', () => {
  const source = readFileSync(new URL('../tools/rocket-rhi-frame-gpu.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes("import {runRhiQaCleanup} from './helpers/rhi-qa-cleanup.mjs';"));
  assert.ok(source.includes('}catch(error){primaryFailure={error};}'));
  assert.ok(source.includes('await runRhiQaCleanup(cleanup,primaryFailure);'));
  assert.ok(source.includes('cleanup.push(retainedStep(()=>owner.layer?.dispose()),retainedStep(()=>owner.rhi.dispose()))'));
  assert.ok(source.includes('cleanup.push(()=>budgetQa?.close(),()=>layer?.dispose(),()=>rhi?.dispose(),()=>emitterReference?.restore())'));
  assert.ok(source.includes('for(const texture of parentCacheTextures)cleanup.push(()=>{texture.destroy();texturesDestroyed++;})'));
  assert.ok(source.indexOf("cleanup.push(()=>save('parent-cache-cleanup.json'") < source.indexOf('cleanup.push(()=>rawDevice?.destroy())'));
  assert.ok(source.includes("'tools/helpers/rhi-qa-cleanup.mjs'"));
});
