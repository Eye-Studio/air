import { imageryTileUrl, imageryZoomForHeight, SOURCE_METADATA } from '../../engine/world/planet-surface-source.mjs';
import { imageryWindowAt } from '../../engine/world/planet-imagery-window.mjs';
import {
  bmngCrossBlendInterior,
  bmngIndexedImageryDemandZoom,
  bmngReversibleCrossLevelWeight,
} from '../../engine/world/bmng-footprint-lod.mjs';
import { createIndexedImageryPack, createGlobalImageryPack } from './indexed-imagery-pack.mjs';
import { composePlanetDetail } from './planet-detail-imagery.mjs';
import { createStreamedDetailPack } from './streamed-detail-imagery.mjs';

const MAX_BYTES = 2 * 1024 * 1024;

export function bmngCrossLevelBlendOptIn(page = typeof location === 'undefined' ? null : location) {
  if (!page?.hostname) return false;
  if (page.hostname !== '127.0.0.1' && page.hostname !== 'localhost') return false;
  const params = new URLSearchParams(page.search ?? '');
  return params.get('framePerf') === '1' && params.get('bmngAtomicInactiveLayer') === '1';
}

export function adjacentBmngImageryZoom(a, b) {
  return Number.isInteger(a) && Number.isInteger(b) && Math.abs(a - b) === 1;
}

function bmngImageryBoundsPositive(a) {
  return a
    && Number.isFinite(a.latMin) && Number.isFinite(a.latMax)
    && Number.isFinite(a.lonMin) && Number.isFinite(a.lonMax)
    && a.latMin < a.latMax && a.lonMin < a.lonMax;
}

export function bmngImageryBoundsOverlap(a, b) {
  if (!bmngImageryBoundsPositive(a) || !bmngImageryBoundsPositive(b)) return false;
  if (!(a.latMin < b.latMax && b.latMin < a.latMax)) return false;
  const shift = 360 * Math.round((a.lonMin + a.lonMax - b.lonMin - b.lonMax) / 720);
  const lonMin = b.lonMin + shift;
  const lonMax = b.lonMax + shift;
  return a.lonMin < lonMax && lonMin < a.lonMax;
}

export async function composeImageryWindow(plan, tiles) {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(plan.width, plan.height)
    : Object.assign(document.createElement('canvas'), { width: plan.width, height: plan.height });
  const context = canvas.getContext('2d', { alpha: true, colorSpace: 'srgb' });
  if (!context) throw Error('Imagery compositor unavailable');
  for (let i = 0; i < tiles.length; i++) if (tiles[i]) context.drawImage(tiles[i], plan.tiles[i].offsetX, plan.tiles[i].offsetY);
  return typeof canvas.transferToImageBitmap === 'function' ? canvas.transferToImageBitmap()
    : createImageBitmap(canvas, { colorSpaceConversion: 'none' });
}
export function createPlanetImagery({ fetch: fetchPort = globalThis.fetch,
  decode = blob => createImageBitmap(blob, { colorSpaceConversion: 'none' }),
  compose = composeImageryWindow, composeDetail = composePlanetDetail, detailPack,
  onTile, onStatus = () => {}, signal, maxResident = 8, localManifest, indexedPack,
  bmngCrossLevelBlend = bmngCrossLevelBlendOptIn(typeof location !== 'undefined' ? location : null),
  bmngFootprintLodOptIn = false } = {}) {
  if (typeof fetchPort !== 'function' || typeof decode !== 'function' || typeof onTile !== 'function') throw TypeError('Imagery host ports required');
  if (typeof compose !== 'function') throw TypeError('Imagery compositor port required');
  if (!Number.isInteger(maxResident) || maxResident < 4 || maxResident > 32) throw RangeError('Imagery residency budget');
  const resident = new Map(), failures = new Map();
  const lifetime = new AbortController();
  let desired = null, activeKey = '', pending = null, pendingKey = '', pendingAbort = null, disposed = false;
  let activeMask = 0;
  let refreshRequested = false;
  let installedStatus = '', lastStatus = '';
  let transferPhase = null;
  let publishedZoom = null;
  let publishedBounds = null;
  let crossHandoffKey = '';
  let activeTransition = null;
  let handoffBounds = null;
  let lastNadirFootprintMeters = 0;
  let lastBodyRadiusMeters = 0;
  const phase = kind => { transferPhase = { kind, since: performance.now() }; };
  const formatStatus = (text, detailed) => detailed
    ? `Planet imagery · ${text}` : `NASA imagery · source 500 m · ${text}`;
  const reportStatus = text => { if (!disposed) { lastStatus = text; onStatus(text); } };
  const status = (text, detailed = false) => reportStatus(formatStatus(text, detailed));
  const readyStatus = (text, detailed = false, report = true) => {
    installedStatus = formatStatus(text, detailed);
    if (report) reportStatus(installedStatus);
  };

  function clearImageryTransitionState() {
    crossHandoffKey = '';
    activeTransition = null;
    handoffBounds = null;
  }

  function wantsCrossLevelInactive(plan) {
    if (!bmngCrossLevelBlend || !indexedPack || plan.parentPlan) return false;
    if (!(activeMask === 15 && publishedZoom != null && publishedBounds != null)) return false;
    if (!adjacentBmngImageryZoom(plan.zoom, publishedZoom)
      || !bmngImageryBoundsOverlap(plan.bounds, publishedBounds)) return false;
    if (bmngFootprintLodOptIn && lastNadirFootprintMeters > 0 && lastBodyRadiusMeters > 0) {
      const weight = bmngReversibleCrossLevelWeight(
        lastNadirFootprintMeters, lastBodyRadiusMeters, publishedZoom, plan.zoom);
      return bmngCrossBlendInterior(weight);
    }
    return true;
  }

  async function publishSatelliteImagery(plan, image, mask, source,
    { preparing = false, label, demandKey = plan.key } = {}) {
    if (disposed || desired?.key !== demandKey) return;
    if (image.width !== 1024 || image.height !== 1024) throw Error('Invalid imagery atlas dimensions');
    const crossInactive = mask === 15 && wantsCrossLevelInactive(plan);
    phase('atlas-upload');
    const sample = {
      ...plan,
      kind: 'satellite-imagery',
      image,
      coverageMask: mask,
      source,
      zoom: plan.zoom,
      bmngCrossLevelInactive: crossInactive,
      primaryZoom: crossInactive ? publishedZoom : undefined,
    };
    const witness = await onTile(sample);
    if (!disposed && desired?.key === demandKey) {
      if (crossInactive && witness?.crossStandby) {
        crossHandoffKey = plan.key;
        handoffBounds = plan.bounds;
        activeTransition = Object.freeze({
          sessionKey: witness.sessionKey ?? '',
          planKey: plan.key,
          transitionId: witness.transitionId,
          zoom: plan.zoom,
        });
      } else if (!crossInactive) {
        activeKey = preparing ? `${plan.key}/parents` : plan.key;
        activeMask = mask;
        publishedZoom = plan.zoom;
        publishedBounds = plan.bounds;
        clearImageryTransitionState();
      }
      if (witness?.bmngPromoted) {
        activeKey = plan.key;
        activeMask = mask;
        publishedZoom = plan.zoom;
        publishedBounds = plan.bounds;
        clearImageryTransitionState();
      }
      if (!crossInactive || witness?.bmngPromoted) {
        if (preparing) {
          readyStatus(`${label || source?.label || 'Imagery'} · preparing finer photos`, true);
        } else {
          const coverage = mask === 15
            ? 'ready' : `partial ${mask.toString(2).replaceAll('0', '').length}/4`;
          readyStatus(`${coverage} ${plan.key} · ${mask === 15
            ? (indexedPack ? 'NASA BMNG permanent pack' : 'NASA GIBS')
            : 'global parent for missing children'}`);
        }
      }
    }
  }

  function shouldCancelTransition() {
    return !!crossHandoffKey && desired?.key != null && desired.key !== crossHandoffKey;
  }

  function completeTransition({ sessionKey, planKey, transitionId, terminal, zoom }) {
    if (disposed || !activeTransition || crossHandoffKey !== planKey) return false;
    if (activeTransition.sessionKey !== sessionKey
      || activeTransition.planKey !== planKey
      || activeTransition.transitionId !== transitionId) return false;
    if (terminal === 'cancel') {
      clearImageryTransitionState();
      return true;
    }
    if (terminal !== 'promote') return false;
    activeKey = planKey;
    activeMask = 15;
    publishedZoom = zoom ?? activeTransition.zoom;
    publishedBounds = handoffBounds ?? publishedBounds;
    clearImageryTransitionState();
    installedStatus = formatStatus(`ready ${planKey} · 4/4 · ${indexedPack ? 'NASA BMNG permanent pack' : 'NASA GIBS'}`);
    reportStatus(installedStatus);
    return true;
  }

  function ackPromotion(args) {
    const transitionId = args.transitionId ?? args.promotionToken;
    return completeTransition({ ...args, transitionId, terminal: 'promote' });
  }

  const abort = () => dispose();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) dispose();
  const assetRoot='/assets/world/imagery/nasa-blue-marble';
  const manifestReady=indexedPack?Promise.resolve({tiles:{}}):localManifest!==undefined?Promise.resolve(localManifest):(async()=>{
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
      const entry=indexedPack
        ? await indexedPack.entry(tile, controller.signal) : manifest.tiles?.[tile.key];
      if(indexedPack&&!entry)throw Error('Permanent imagery level unavailable');
      const file=`${tile.zoom}/${tile.x}/${tile.y}.jpg`;
      if(entry&&(entry.file!==file||!/^[a-f0-9]{64}$/.test(entry.sha256)))throw Error('Invalid permanent imagery entry');
      const response = await fetchPort(entry?`${entry.root || assetRoot}/${file}?sha256=${entry.sha256}`:imageryTileUrl(tile), { signal: controller.signal, cache: 'force-cache', credentials: 'omit' });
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
    phase('parent-images');
    if (plan.parentPlan) {
      const source = plan.source || detailPack.source;
      const label = source?.label || 'Detailed photos';
      const resolution = Number.isFinite(source?.sourceResolutionMeters)
        ? `source ${source.sourceResolutionMeters} m` : 'source resolution unspecified';
      status(`loading ${label} ${resolution} ${plan.key} over NASA parent`, true);
      const parents = [];
      for (const { tile } of plan.parentPlan.tiles) parents.push(await cachedTile(tile, jobSignal));
      if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
      if (activeKey !== plan.parentPlan.key || activeMask !== 15) {
        phase('parent-compose');
        const parent = await compose(plan.parentPlan, parents);
        try {
          if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
          phase('parent-upload');
          await publishSatelliteImagery(plan.parentPlan, parent, 15, SOURCE_METADATA.imagery,
            { demandKey: plan.key });
          if (!disposed && desired?.key === plan.key && !crossHandoffKey) {
            activeKey = plan.parentPlan.key;
            readyStatus(`ready ${activeKey} · 4/4 · ${indexedPack ? 'NASA BMNG permanent pack' : 'NASA GIBS'}`, false, false);
          }
        } finally { parent.close?.(); }
      }
      async function publishDetails(details, preparing = false) {
        if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
        const installedSource = detailPack.sourceFor?.(plan, details) || source;
        phase('atlas-compose');
        const image = await composeDetail(plan, parents, details, jobSignal);
        try {
          if (image.width !== 1024 || image.height !== 1024) throw Error('Detailed imagery atlas dimensions');
          if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
          phase('atlas-upload');
          await publishSatelliteImagery(plan, image, 15, installedSource, { preparing, label });
          if (!disposed && desired?.key === plan.key && !crossHandoffKey) {
            const expectedLayers = plan.expectedLayerCount ?? plan.tiles.length;
            const coverage = details.length < expectedLayers
              ? `partial ${details.length}/${expectedLayers} layers; ${preparing ? 'preparing finer photos' : 'missing detail unavailable'}`
              : `${details.length} prepared layers`;
            const installedResolution = Number.isFinite(installedSource?.sourceResolutionMeters)
              ? `nominal source ${installedSource.sourceResolutionMeters} m` : 'source resolution unspecified';
            const posting = Number.isFinite(installedSource?.atlasMetresPerPixel)
              ? ` · atlas ${installedSource.atlasMetresPerPixel.toFixed(2)} m/px N-S` : '';
            readyStatus(`${installedSource?.label || label} · ${installedResolution}${posting} · LOD ${plan.zoom} · ${coverage} · NASA under remaining nodata${installedSource?.license ? ' · ' + installedSource.license : ''}`, true);
          }
        } finally { image.close?.(); }
        phase('photo-source');
      }
      phase('photo-source');
      const details = await detailPack.load(plan, jobSignal, images => publishDetails(images, true));
      await publishDetails(details);
      return;
    }
    status(`loading ${plan.key} · 0/4`);
    const images = new Array(4).fill(null);
    const manifest = await manifestReady;
    const available = [], online = [];
    plan.tiles.forEach(({ tile }, i) => {
      (resident.has(tile.key) || manifest.tiles?.[tile.key] || indexedPack ? available : online).push(i);
    });
    // Read permanent/cached children before waiting on an unreliable remote source.
    const errors = [];
    async function readChild(i) {
      try { images[i] = await cachedTile(plan.tiles[i].tile, jobSignal); }
      catch (error) {
        if (disposed || jobSignal.aborted || desired?.key !== plan.key) throw error;
        errors.push(error);
      }
    }
    for (const i of available) {
      if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
      await readChild(i);
    }
    if (available.length && available.length < 4) await publish(plan, images, jobSignal);
    let publication = Promise.resolve();
    function publishSnapshot() {
      const snapshot = images.slice();
      publication = publication.then(() => publish(plan, snapshot, jobSignal));
      return publication;
    }
    // Two bounded workers: a stalled/failed child must not block all neighbors.
    let next = 0;
    async function worker() {
      while (next < online.length) {
        const i = online[next++];
        if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
        await readChild(i);
        status(`loading ${plan.key} · ${images.filter(Boolean).length}/4`);
        if (images[i]) await publishSnapshot();
      }
    }
    // Abort is advisory: retain this job until BOTH actual workers settle.
    const results = await Promise.allSettled([worker(), worker()]);
    const rejected = results.find(result => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    await publishSnapshot();
    if (errors.length) throw new AggregateError(errors, `${errors.length} imagery children unavailable: ${errors[0].message}`);
  }
  async function publish(plan, images, jobSignal) {
    if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
    const mask = images.reduce((bits, image, i) => bits | (image ? 1 << i : 0), 0);
    if (!mask || (activeKey === plan.key && activeMask === mask)) return;
    phase('atlas-compose');
    const image = await compose(plan, images);
    try {
      if (image.width !== plan.width || image.height !== plan.height) throw Error('Invalid imagery atlas dimensions');
      if (disposed || jobSignal.aborted || desired?.key !== plan.key) return;
      phase('atlas-upload');
      await publishSatelliteImagery(plan, image, mask, SOURCE_METADATA.imagery);
    } finally {
      image.close?.();
    }
  }
  function update(view) {
    const { latitude, longitude, height, nadirFootprintMeters, bodyRadiusMeters } = view;
    if (disposed) return;
    if (Number.isFinite(nadirFootprintMeters) && nadirFootprintMeters > 0) lastNadirFootprintMeters = nadirFootprintMeters;
    if (Number.isFinite(bodyRadiusMeters) && bodyRadiusMeters > 0) lastBodyRadiusMeters = bodyRadiusMeters;
    if (height > (indexedPack?.maximumHeight ?? 1000000)) {
      desired = null;
      pendingAbort?.abort(Error('Imagery overview selected'));
      const needsClear = activeKey || activeMask || crossHandoffKey || activeTransition;
      if (needsClear && !pending) {
        pending = Promise.resolve().then(async () => {
          await onTile(null);
          activeKey = '';
          activeMask = 0;
          publishedZoom = null;
          publishedBounds = null;
          clearImageryTransitionState();
          status('global overview');
        }).catch(error => status(error.message)).finally(() => { pending = null; });
      }
      return;
    }
    let imageryZoom;
    if (indexedPack) {
      if (bmngFootprintLodOptIn && lastNadirFootprintMeters > 0 && lastBodyRadiusMeters > 0) {
        imageryZoom = bmngIndexedImageryDemandZoom({
          heightMeters: height,
          nadirFootprintMeters: lastNadirFootprintMeters,
          bodyRadiusMeters: lastBodyRadiusMeters,
          publishedZoom,
        });
      } else {
        imageryZoom = indexedPack.zoomForHeight?.(height) ?? 7;
      }
    } else {
      imageryZoom = Math.max(1, imageryZoomForHeight(height));
    }
    const parentPlan = imageryWindowAt(latitude, longitude, imageryZoom);
    const candidate = detailPack?.plan(parentPlan, view);
    // After a detailed-source failure, use the real parent instead of retrying each frame.
    const plan = candidate && !failures.has(candidate.key) ? candidate : parentPlan;
    desired = plan;
    if (pending) {
      if (pendingKey && pendingKey !== plan.key) pendingAbort?.abort(Error('Imagery camera window changed'));
      return;
    }
    if (crossHandoffKey && plan.key !== crossHandoffKey) {
      if (installedStatus && lastStatus !== installedStatus) reportStatus(installedStatus);
      return;
    }
    if (crossHandoffKey && plan.key === crossHandoffKey && !pending && !refreshRequested) {
      if (installedStatus && lastStatus !== installedStatus) reportStatus(installedStatus);
      return;
    }
    if (!refreshRequested && activeKey === plan.key && activeMask === 15) {
      if (installedStatus && lastStatus !== installedStatus) reportStatus(installedStatus);
      return;
    }
    if ((failures.get(plan.key) || 0) >= 2) return;
    refreshRequested = false;
    const controller = new AbortController(); pendingAbort = controller; pendingKey = plan.key;
    pending = load(plan, controller.signal).catch(error => {
      if (!disposed && !controller.signal.aborted) {
        failures.set(plan.key, (failures.get(plan.key) || 0) + 1);
        if (failures.size > 32) failures.delete(failures.keys().next().value);
        const covered = activeKey === plan.key ? activeMask.toString(2).replaceAll('0', '').length : 0;
        status(covered ? `partial ${plan.key} · ${covered}/4 · missing children use global parent; ${error.message}`
          : `unavailable ${plan.key}: ${error.message}; previous surface retained`);
      }
    }).finally(() => { pending = null; pendingKey = ''; pendingAbort = null; transferPhase = null; });
  }
  function dispose() {
    if (disposed) return;
    disposed = true; lifetime.abort(); pendingAbort?.abort(); signal?.removeEventListener('abort', abort);
    for (const image of resident.values()) image.close?.();
    resident.clear();
    publishedZoom = null;
    publishedBounds = null;
    clearImageryTransitionState();
    indexedPack?.clear?.();
    detailPack?.dispose?.();
  }
  function retry() {
    if (disposed) throw Error('Planet imagery disposed');
    // Do not reopen a breaker underneath an in-flight job or duplicate its IO.
    if (pending) return false;
    detailPack?.retry?.();
    failures.clear();
    refreshRequested = true;
    return true;
  }
  return Object.freeze({ update, dispose, retry, ackPromotion, completeTransition, shouldCancelTransition,
    settled: () => pending || Promise.resolve(),
    stats: () => {
      const source = detailPack?.stats?.();
      const activity = transferPhase?.kind === 'photo-source' && source?.ioPhase
        ? source.ioPhase : transferPhase;
      return { activeKey, coverageMask: activeMask, resident: resident.size,
        pending: !!pending, failedWindows: failures.size,
        crossHandoffKey, promotionPending: !!activeTransition,
        phase: activity ? { ...activity, ageMs: Math.max(0, performance.now() - activity.since) }
          : { kind: 'idle', ageMs: 0 },
        sourceUnavailable: source?.unavailable === true || source?.regionalUnavailable === true
          || source?.regionalFailures > 0 || source?.failedWindows > 0 };
    } });
}
if (typeof window !== 'undefined') window.EnginePlanetImagery = Object.freeze({ create: createPlanetImagery,
  createIndexedPack: createIndexedImageryPack, createGlobalPack: createGlobalImageryPack,
  createDetailPack: createStreamedDetailPack });
