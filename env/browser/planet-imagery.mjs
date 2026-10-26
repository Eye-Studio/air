import { imageryTileUrl, imageryZoomForHeight, SOURCE_METADATA } from '../../engine/world/planet-surface-source.mjs';
import { imageryWindowAt } from '../../engine/world/planet-imagery-window.mjs';

const MAX_BYTES = 2 * 1024 * 1024;
export async function composeImageryWindow(plan, tiles) {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(plan.width, plan.height)
    : Object.assign(document.createElement('canvas'), { width: plan.width, height: plan.height });
  const context = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' });
  if (!context) throw Error('Imagery compositor unavailable');
  for (let i = 0; i < tiles.length; i++) context.drawImage(tiles[i], plan.tiles[i].offsetX, plan.tiles[i].offsetY);
  return typeof canvas.transferToImageBitmap === 'function' ? canvas.transferToImageBitmap()
    : createImageBitmap(canvas, { colorSpaceConversion: 'none' });
}
export function createPlanetImagery({ fetch: fetchPort = globalThis.fetch,
  decode = blob => createImageBitmap(blob, { colorSpaceConversion: 'none' }),
  compose = composeImageryWindow, onTile, onStatus = () => {}, signal, maxResident = 8, localManifest } = {}) {
  if (typeof fetchPort !== 'function' || typeof decode !== 'function' || typeof onTile !== 'function') throw TypeError('Imagery host ports required');
  if (typeof compose !== 'function') throw TypeError('Imagery compositor port required');
  if (!Number.isInteger(maxResident) || maxResident < 4 || maxResident > 32) throw RangeError('Imagery residency budget');
  const resident = new Map(), failures = new Map();
  const lifetime = new AbortController();
  let desired = null, activeKey = '', pending = null, pendingKey = '', pendingAbort = null, disposed = false;
  const abort = () => dispose();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) dispose();
  const status = text => { if (!disposed) onStatus(`NASA imagery · source 500 m · ${text}`); };
  const assetRoot='/assets/world/imagery/nasa-blue-marble';
  const manifestReady=localManifest!==undefined?Promise.resolve(localManifest):(async()=>{
    const controller=new AbortController();
    const stop=()=>controller.abort(lifetime.signal.reason);
    lifetime.signal.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(()=>controller.abort(Error('Imagery manifest timeout')),10000);
    try {
      if(lifetime.signal.aborted)stop();
      const response=await fetchPort(`${assetRoot}/manifest.json`,{signal:controller.signal,cache:'no-cache'});
      if(!response.ok)throw Error(`Imagery manifest HTTP ${response.status}`);
      const reader=response.body.getReader(),parts=[];let size=0;
      try{for(;;){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536||parts.length>=1024)throw Error('Imagery manifest budget');parts.push(value);}}
      catch(error){await reader.cancel(error).catch(()=>{});throw error;}finally{reader.releaseLock();}
      const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
      const manifest=JSON.parse(new TextDecoder().decode(bytes));
      if(manifest.version!==1||!manifest.tiles)throw Error('Imagery manifest schema');
      return manifest;
    } catch(error){status(`local pack unavailable; online source: ${error.message}`);return {tiles:{}};}
    finally{clearTimeout(timer);lifetime.signal.removeEventListener('abort',stop);}
  })();

  async function readTile(tile, jobSignal) {
    const controller = new AbortController();
    const stop = () => controller.abort(lifetime.signal.reason);
    lifetime.signal.addEventListener('abort', stop, { once: true });
    jobSignal.addEventListener('abort', stop, { once: true });
    if (lifetime.signal.aborted || jobSignal.aborted) stop();
    const timer = setTimeout(() => controller.abort(Error('Imagery request timeout')), 20000);
    let reader;
    try {
      const manifest=await manifestReady;
      if(controller.signal.aborted)throw controller.signal.reason;
      const entry=manifest.tiles?.[tile.key];
      const file=`${tile.zoom}/${tile.x}/${tile.y}.jpg`;
      if(entry&&(entry.file!==file||!/^[a-f0-9]{64}$/.test(entry.sha256)))throw Error('Invalid permanent imagery entry');
      const response = await fetchPort(entry?`${assetRoot}/${file}?sha256=${entry.sha256}`:imageryTileUrl(tile), { signal: controller.signal, cache: 'force-cache', credentials: 'omit' });
      if (!response.ok) throw Error(`Imagery HTTP ${response.status}`);
      if (!response.headers.get('content-type')?.toLowerCase().startsWith('image/jpeg')) throw Error('Imagery response must be JPEG');
      if (Number(response.headers.get('content-length')) > MAX_BYTES) throw RangeError('Imagery byte budget');
      reader = response.body.getReader();
      const parts = []; let size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES || parts.length >= 4096) throw RangeError('Imagery byte budget');
        parts.push(value);
      }
      const bytes = new Uint8Array(size); let offset = 0;
      for (const part of parts) { bytes.set(part, offset); offset += part.length; }
      if (bytes[0] !== 255 || bytes[1] !== 216) throw Error('Invalid imagery JPEG');
      if(entry){
        const digest=new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes));
        const hash=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
        if(bytes.length!==entry.bytes||hash!==entry.sha256)throw Error('Permanent imagery integrity mismatch');
      }
      const image = await decode(new Blob([bytes], { type: 'image/jpeg' }));
      if (disposed || controller.signal.aborted || image.width !== 512 || image.height !== 512) {
        image.close?.(); throw Error('Imagery cancelled or invalid tile dimensions');
      }
      return image;
    } catch (error) {
      await reader?.cancel(error).catch(() => {});
      throw error;
    } finally {
      reader?.releaseLock(); clearTimeout(timer);
      lifetime.signal.removeEventListener('abort', stop);
      jobSignal.removeEventListener('abort', stop);
    }
  }

  async function cachedTile(tile, jobSignal) {
    let image = resident.get(tile.key);
    if (!image) {
      image = await readTile(tile, jobSignal);
      if (disposed) { image.close?.(); return; }
      resident.set(tile.key, image);
    }
    resident.delete(tile.key); resident.set(tile.key, image);
    while (resident.size > maxResident) {
      const key = resident.keys().next().value;
      resident.get(key).close?.(); resident.delete(key);
    }
    return image;
  }
  async function load(plan, jobSignal) {
    status(`loading ${plan.key} · 0/4`);
    const images = [];
    for (const { tile } of plan.tiles) {
      if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
      images.push(await cachedTile(tile, jobSignal));
      status(`loading ${plan.key} · ${images.length}/4`);
    }
    if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
    const image = await compose(plan, images);
    try {
      if (image.width !== plan.width || image.height !== plan.height) throw Error('Invalid imagery atlas dimensions');
      if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
      await onTile({ ...plan, kind: 'satellite-imagery', image, source: SOURCE_METADATA.imagery });
      if (!disposed && desired?.key === plan.key) { activeKey = plan.key; status(`ready ${plan.key} · 4/4 · NASA GIBS`); }
    } finally {
      image.close?.();
    }
  }
  function update({ latitude, longitude, height }) {
    if (disposed) return;
    if (height > 1000000) {
      desired = null;
      pendingAbort?.abort(Error('Imagery overview selected'));
      if (activeKey && !pending) {
        pending = Promise.resolve().then(()=>onTile(null)).then(() => { activeKey = ''; status('global overview'); }).catch(error=>status(error.message)).finally(() => { pending = null; });
      }
      return;
    }
    const plan = imageryWindowAt(latitude, longitude, Math.max(1, imageryZoomForHeight(height)));
    desired = plan;
    if (pending) {
      if (pendingKey && pendingKey !== plan.key) pendingAbort?.abort(Error('Imagery camera window changed'));
      return;
    }
    if (activeKey === plan.key || (failures.get(plan.key) || 0) >= 2) return;
    const controller = new AbortController(); pendingAbort = controller; pendingKey = plan.key;
    pending = load(plan, controller.signal).catch(error => {
      if (!disposed && !controller.signal.aborted) {
        failures.set(plan.key, (failures.get(plan.key) || 0) + 1);
        if (failures.size > 32) failures.delete(failures.keys().next().value);
        status(`unavailable ${plan.key}: ${error.message}; previous surface retained`);
      }
    }).finally(() => { pending = null; pendingKey = ''; pendingAbort = null; });
  }
  function dispose() {
    if (disposed) return;
    disposed = true; lifetime.abort(); pendingAbort?.abort(); signal?.removeEventListener('abort', abort);
    for (const image of resident.values()) image.close?.();
    resident.clear();
  }
  return Object.freeze({ update, dispose, settled: () => pending || Promise.resolve(), stats: () => ({ activeKey, resident: resident.size, pending: !!pending }) });
}
if (typeof window !== 'undefined') window.EnginePlanetImagery = Object.freeze({ create: createPlanetImagery });
