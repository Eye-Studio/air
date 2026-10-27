import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { verifyPointReliefRelease } from '../tools/verify-point-relief-release.mjs';
import { POINT_RELIEF_HTTP_ROOT as root, pointReliefPlan } from '../engine/terrain/point-relief-demand.mjs';
import { COPERNICUS_GLO30_NOTICE as notice, COPERNICUS_GLO30_DISCLAIMER as disclaimer,
  COPERNICUS_GLO30_LICENSE_URL as url } from '../engine/terrain/copernicus-source.mjs';

const headers = { 'x-air-world-data': '1', 'content-type': 'application/json' };
const plan = pointReliefPlan(23, 0);
const license = { url, notice, disclaimer, endorsement: false };
const json = (state, status = 200) => new Response(JSON.stringify({ root, key: plan.key, ...state }), { status, headers });

test('point release probe is HTTPS only and HEAD does not prepare missing data', async () => {
  let count = 0;
  const fetcher = async (address, options) => {
    count++; assert.equal(options.method, 'HEAD'); assert.equal(options.redirect, 'error');
    assert.equal(address.pathname, root + '/' + plan.file.replace('.bin', '.json'));
    return new Response(null, { status: 404, headers });
  };
  for (const address of ['http://localhost/', 'https://user@localhost/', 'https://localhost/sub/', 'https://localhost/?x=1']) {
    await assert.rejects(verifyPointReliefRelease(address, { fetcher }));
  }
  assert.equal(count, 0);
  assert.deepEqual(await verifyPointReliefRelease('https://localhost/', { fetcher }),
    { address: 'https://localhost/', status: 'ready', prepared: false });
  assert.equal(count, 1);
});

test('point release rejects foreign service, pending deadline and absent licence', async () => {
  await assert.rejects(verifyPointReliefRelease('https://localhost/', {
    fetcher: async () => new Response(null, { status: 200 }) }), /marker/);
  await assert.rejects(verifyPointReliefRelease('https://localhost/', { prepare: true,
    fetcher: async () => json({ status: 'ready' }) }), /licence/);
  await assert.rejects(verifyPointReliefRelease('https://localhost/', { prepare: true, deadlineMs: 20, pollMs: 1,
    fetcher: async () => json({ status: 'preparing' }, 202) }), /timeout|aborted/i);
  await assert.rejects(verifyPointReliefRelease('https://localhost/', { prepare: true,
    fetcher: async () => json({ status: 'ready', license, entry: {} }) }), /receipt/);
});

test('point release accepts actual pinned default-region bytes and rejects corruption', async t => {
  const path = new URL('../assets/world/terrain/copernicus-dem-30m/' + plan.file, import.meta.url);
  let bytes, entry;
  try { bytes = await readFile(path); entry = JSON.parse(await readFile(new URL(path.href.replace('.bin', '.json')), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') { t.skip('Permanent Copernicus point region absent'); return; } throw error; }
  const fetcher = async address => address.pathname.endsWith('.json') ? json({ status: 'ready', license, entry })
    : new Response(bytes, { headers: { ...headers, 'content-type': 'application/octet-stream' } });
  const result = await verifyPointReliefRelease('https://localhost/', { prepare: true, fetcher });
  assert.equal(result.key, plan.key); assert.equal(result.bytes, 1052676);
  bytes = Buffer.from(bytes); bytes[0] ^= 1;
  await assert.rejects(verifyPointReliefRelease('https://localhost/', { prepare: true, fetcher }), /integrity/);
});
