import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';

/** Local QA asset adapter. No network, placeholder or browser security bypass. */
export function createHeadlessLocalTextures(root) {
  root = resolve(root); const inputs = new Map();
  async function fetch(input) {
    const url = new URL(typeof input === 'string' ? input : input.url, 'https://air.test/');
    assert.equal(url.origin, 'https://air.test');
    const relative = decodeURIComponent(url.pathname).replace(/^\//, '');
    assert.ok(relative.startsWith('assets/')); const path = resolve(root, relative);
    assert.ok(path.startsWith(root + sep), 'Asset must remain inside selected checkout');
    const data = await readFile(path);
    assert.ok(data.length > 0 && data.length <= 64 * 1024 * 1024);
    inputs.set(relative, { bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') });
    return new Response(data);
  }
  async function createImageBitmap(blob) {
    const data = Buffer.from(await blob.arrayBuffer()); let width, height;
    const png = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (png) { width = data.readUInt32BE(16); height = data.readUInt32BE(20); }
    else {
      assert.equal(data.readUInt16BE(0), 0xffd8, 'Only real PNG/JPEG QA assets supported');
      for (let offset = 2; offset < data.length - 8;) {
        assert.equal(data[offset], 255); const marker = data[offset + 1], size = data.readUInt16BE(offset + 2);
        if ([192, 193, 194].includes(marker)) { height = data.readUInt16BE(offset + 5); width = data.readUInt16BE(offset + 7); break; }
        assert.ok(size >= 2); offset += size + 2;
      }
    }
    assert.ok(width > 0 && height > 0 && width <= 4096 && height <= 4096 && width * height <= 16 * 1024 * 1024,
      'Bounded decoded asset required; no implicit downscaling');
    let rgba;
    if (png) rgba = PNG.sync.read(data).data;
    else rgba = await new Promise((resolve, reject) => {
      const expected = width * height * 4, chunks = [], messages = []; let length = 0;
      const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-threads', '1', '-i', 'pipe:0',
        '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      const timer = setTimeout(() => child.kill(), 30000);
      child.stdout.on('data', bytes => { length += bytes.length; if (length > expected) child.kill(); else chunks.push(bytes); });
      child.stderr.on('data', bytes => messages.push(bytes)); child.stdin.on('error', () => {});
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', code => { clearTimeout(timer); code || length !== expected
        ? reject(Error('Bounded JPEG decode failed: ' + Buffer.concat(messages))) : resolve(Buffer.concat(chunks, length)); });
      child.stdin.end(data);
    });
    return { width, height, data: rgba, close() { this.data = null; } };
  }
  function copyExternal(queue, source, destination, size) {
    const image = source.source; assert.ok(image.data && image.data.length === image.width * image.height * 4);
    let data = image.data;
    if (source.flipY) {
      data = new Uint8Array(image.data.length);
      for (let y = 0; y < image.height; y++) data.set(image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4), (image.height - y - 1) * image.width * 4);
    }
    queue.writeTexture(destination, data, { bytesPerRow: image.width * 4, rowsPerImage: image.height }, size);
  }
  return { fetch, createImageBitmap, copyExternal, snapshot: () => Object.fromEntries(inputs) };
}
