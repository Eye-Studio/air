import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { attachProfileDownload } from './helpers/public-earth-profile-download.mjs';

test('DOM receipt export follows completed reports and revokes URLs on reset/close', async () => {
  const dom = new JSDOM('<body><canvas id="glcanvas" width="788" height="559"></canvas><input id="reflections" type="checkbox" checked></body>', { url: 'https://localhost:4173/tests/profile/' });
  const urls = [], revoked = [], blobs = [];
  const stop = attachProfileDownload({ document: dom.window.document, MutationObserver: dom.window.MutationObserver,
    URL: { createObjectURL(blob) { blobs.push(blob); const u = 'blob:receipt-' + blobs.length; urls.push(u); return u; }, revokeObjectURL: u => revoked.push(u) }, Blob });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const pre = dom.window.document.createElement('pre'); pre.id = 'gpuBurstReport'; pre.textContent = '{';
  dom.window.document.body.append(pre); await flush(); assert.equal(urls.length, 0);
  pre.textContent = JSON.stringify({ frames: 240, snapshot: { gpuFrame: { count: 120 } } });
  await flush(); assert.equal(urls.length, 1);
  const receipt = JSON.parse(await blobs[0].text());
  assert.equal(receipt.report.frames, 240); assert.deepEqual(receipt.canvas, { width: 788, height: 559 });
  assert.deepEqual(receipt.settings, [{ id: 'reflections', value: 'on', checked: true }]);
  assert.equal(dom.window.document.getElementById('publicProfileDownload').download, 'public-earth-profile.json');
  await flush(); assert.equal(urls.length, 1);
  pre.remove(); await flush(); assert.deepEqual(revoked, urls);
  dom.window.document.body.append(pre); await flush(); assert.equal(urls.length, 2);
  stop(); stop(); assert.deepEqual(revoked, urls);
  pre.textContent = '{}'; await flush(); assert.equal(urls.length, 2);
  dom.window.close();
});
