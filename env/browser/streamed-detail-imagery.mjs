import { createPlanetDetailPack } from './planet-detail-imagery.mjs';
import { planPlanetDetail, retainPlanetDetailPlan } from '../../engine/world/detail-imagery-plan.mjs';
import { planDetailImageryDemand, planDetailImageryParents } from '../../engine/world/detail-imagery-demand.mjs';
import { selectImageryProvider, SWISSIMAGE } from '../../engine/world/imagery-provider-policy.mjs';
import { SWISSIMAGE_SOURCE } from '../../engine/world/swissimage-source.mjs';
import { createProgressivePhotoSource } from './progressive-photo-source.mjs';

const ROOT = '/world-data/imagery-detail/worldcover-annual-v3';

/** Atlas window identity without progressive layer membership / await-stream suffixes. */
function detailWindowIdentity(plan) {
  if (!plan?.key) return '';
  const key = String(plan.key).replace(/\/await-stream$/, '').replace(/\/partial$/, '');
  const layers = key.indexOf('/layers/');
  return layers >= 0 ? key.slice(0, layers) : key;
}

/** Same planetary atlas/material, but geographic demand is not limited to the fixture catalog. */
function createWorldcoverDetailPack(options = {}) {
  const fetchPort = options.fetch || globalThis.fetch;
  const residentCache = options.residentCache || new Map();
  const prepared = createPlanetDetailPack({ ...options, residentCache });
  const streamed = createPlanetDetailPack({ ...options, root: ROOT, residentCache });
  const lifetime = new AbortController();
  const source = createProgressivePhotoSource({ root: ROOT, pack: streamed, fetch: fetchPort,
    waitForRetry: options.waitForRetry || undefined, signal: lifetime.signal });
  let stickyPlan = null;
  return {
    plan(parent, view) {
      const local = prepared.plan(parent, view);
      if (source.stats().unavailable && !source.stats().ready || view.allowDetail === false) {
        stickyPlan = local || null;
        return local;
      }
      const localTiles = new Map(local?.tiles.map(item => [item.tile.key, item]) || []);
      let fresh = null;
      for (let maximumZoom = 14; maximumZoom >= 8; maximumZoom--) {
        const demand = planDetailImageryDemand({ ...view, maximumZoom });
        if (!demand) {
          stickyPlan = null;
          return null;
        }
        const catalog = { tiles: demand.tiles.map(({ tile, latitude, longitude, zoom }) =>
          ({ key: tile.key, latitude, longitude, zoom, file: `tiles/${zoom}/${tile.x}/${tile.y}.png` })) };
        const plan = planPlanetDetail(parent, view, catalog);
        if (plan) {
          if (plan.tiles.every(item => localTiles.has(item.tile.key))) {
            fresh = local;
            break;
          }
          const children = plan.tiles.map(item => localTiles.has(item.tile.key)
            ? { ...localTiles.get(item.tile.key), prepared: true } : item);
          // Retain genuine prepared detail/parents for source nodata within eight layers.
          const childKeys = new Set(children.map(item => item.tile.key));
          const extra = [...localTiles.values()].filter(item => !childKeys.has(item.tile.key)
              && item.tile.zoom <= plan.zoom + 1)
            .sort((a, b) => b.tile.zoom - a.tile.zoom).slice(0, 8 - children.length)
            .map(item => ({ ...item, prepared: true }));
          const layers = [...extra, ...children];
          const parents = planDetailImageryParents({ ...plan, tiles: layers }, view).map(item => ({
            tile: item.tile, entry: { key: item.tile.key, latitude: item.latitude,
              longitude: item.longitude, zoom: item.zoom,
              file: `tiles/${item.zoom}/${item.tile.x}/${item.tile.y}.png` },
          }));
          const tiles = [...layers, ...parents].sort((a, b) => a.tile.zoom - b.tile.zoom
            || a.tile.y - b.tile.y || a.tile.x - b.tile.x);
          const key = `stream/${plan.key}/layers/${tiles.map(item => item.tile.key).join(';')}`;
          const blocked = source.blocked(key);
          const remotes = tiles.filter(item => !item.prepared);
          // Covering prepared catalog (coarser LOD) must stay admitted while a finer
          // stream (e.g. seam z13 at h3000) is still cold/missing. Same-zoom gaps
          // still stream neighbors; promotion happens once remotes are ready.
          if (local && remotes.length && plan.zoom > local.zoom
            && !remotes.every(item => source.has(item.tile.key))) {
            fresh = {
              ...local,
              key: `${local.key}/await-stream`,
              streamed: true,
              awaitStream: true,
              blocked,
              pendingStreamKey: key,
              streamTiles: remotes,
              expectedLayerCount: local.tiles.length,
              tiles: local.tiles.map(item => ({ ...item, prepared: true })),
            };
            break;
          }
          const kept = blocked ? tiles.filter(item => item.prepared || source.has(item.tile.key)) : tiles;
          if (!kept.length) {
            fresh = local;
            break;
          }
          fresh = { ...plan, key: blocked ? `${key}/partial` : key, streamed: true, blocked,
            expectedLayerCount: tiles.length, tiles: kept };
          break;
        }
      }
      const streamFailKey = stickyPlan
        ? String(stickyPlan.pendingStreamKey || stickyPlan.key || '')
          .replace(/\/await-stream$/, '').replace(/\/partial$/, '')
        : '';
      const retained = retainPlanetDetailPlan(stickyPlan, parent, view, {
        fresh,
        failed: !!(streamFailKey && source.blocked(streamFailKey)),
      });
      // Covering retention is geographic; same atlas window must still refresh layer membership.
      stickyPlan = retained && fresh && detailWindowIdentity(retained) === detailWindowIdentity(fresh)
        && retained.key !== fresh.key
        ? fresh
        : (retained || fresh);
      return stickyPlan;
    },
    async load(plan, signal, publishPartial) {
      if (!plan.streamed) return prepared.load(plan, signal);
      const job = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(210000)]);
      if (plan.awaitStream) {
        const localImages = await prepared.load({ tiles: plan.tiles.filter(item => item.prepared) }, job);
        if (localImages.length && publishPartial) await publishPartial(localImages);
        // Do not starve finer stream admission under a covering prepared plan.
        if (!plan.blocked && plan.streamTiles?.length && plan.pendingStreamKey) {
          await source.load({
            key: plan.pendingStreamKey, signal: job, cancelSignal: signal,
            tiles: [...plan.streamTiles].sort((a, b) => b.tile.zoom - a.tile.zoom),
          }).catch(() => {});
        }
        return localImages;
      }
      const localImages = await prepared.load({ tiles: plan.tiles.filter(item => item.prepared) }, job);
      const ordered = remote => {
        const images = new Map([...localImages, ...remote].map(item => [item.tile.key, item]));
        return plan.tiles.map(item => images.get(item.tile.key)).filter(Boolean);
      };
      if (localImages.length && publishPartial && !plan.blocked) await publishPartial(ordered([]));
      const result = await source.load({ key: plan.key, signal: job, cancelSignal: signal,
        // A cold coarse fallback must not delay the requested fine photographs.
        // The ordered() publication above restores coarse-to-fine composition.
        tiles: plan.tiles.filter(item => !item.prepared).sort((a, b) => b.tile.zoom - a.tile.zoom),
        onProgress: publishPartial && (images => publishPartial(ordered(images))) });
      if (result.error && !localImages.length && !result.images.length) throw result.error;
      return ordered(result.images);
    },
    source: prepared.source,
    retry() {
      lifetime.signal.throwIfAborted();
      stickyPlan = null;
      source.retry();
    },
    dispose() {
      stickyPlan = null;
      lifetime.abort(); prepared.dispose(); streamed.dispose(); source.clear();
    },
    stats: () => {
      const state = source.stats(), preparedState = prepared.stats(), streamedState = streamed.stats();
      return { unavailable: state.unavailable, failedWindows: state.failed, ready: state.ready,
        prepared: preparedState, streamed: streamedState,
        ioPhase: streamedState.ioPhase || preparedState.ioPhase };
    },
  };
}

/** Regional photos refine the same planetary material, never a separate surface. */
export function createStreamedDetailPack(options = {}) {
  const residentCache = new Map();
  const fallback = createWorldcoverDetailPack({ ...options, residentCache });
  const provider = SWISSIMAGE;
  const regional = createPlanetDetailPack({ ...options, residentCache,
    root: provider.baseUrl, source: SWISSIMAGE_SOURCE });
  const fetchPort = options.fetch || globalThis.fetch;
  const lifetime = new AbortController();
  const source = createProgressivePhotoSource({ root: provider.baseUrl, pack: regional, fetch: fetchPort,
    waitForRetry: options.waitForRetry || undefined, signal: lifetime.signal,
    validate: entry => entry.source?.id === SWISSIMAGE_SOURCE.id
      && entry.source?.attribution === SWISSIMAGE_SOURCE.attribution
      && Number.isSafeInteger(entry.coveredPixels) && entry.coveredPixels >= 0 && entry.coveredPixels <= 512 ** 2 });

  function sourceFor(plan, details) {
    const sources = [...new Map(details.filter(item => item.entry?.coveredPixels !== 0)
      .map(item => [item.source?.id || item.source?.label,
      item.source]).filter(([, source]) => source)).values()];
    if (!sources.length) return fallback.source;
    return { label: sources.map(source => source.label).join(' + '), sources,
      sourceResolutionMeters: Math.min(...sources.map(source => source.sourceResolutionMeters)),
      attribution: sources.map(source => source.attribution).join('; '),
      license: sources.map(source => source.license).filter(Boolean).join('; '),
      atlasMetresPerPixel: (plan.bounds.latMax - plan.bounds.latMin) * Math.PI / 180 * 6371000 / plan.height };
  }

  let stickyRegional = null;
  return {
    source: fallback.source, sourceFor,
    plan(parent, view) {
      const base = fallback.plan(parent, view);
      if (source.stats().unavailable && !source.stats().ready || view.allowDetail === false || !Number.isFinite(view.metresPerPixel)
        || selectImageryProvider(view)?.id !== provider.id) {
        // Provider / regional gate miss: drop regional sticky immediately.
        stickyRegional = null;
        return base;
      }
      let fresh = null;
      // Reserve four of eight compositor layers for genuine coarse photo parents.
      for (let maximumZoom = provider.maxZoom; maximumZoom >= provider.minZoom; maximumZoom--) {
        const demand = planDetailImageryDemand({ ...view, provider, maximumZoom, maxTiles: 4 });
        if (!demand) continue;
        const catalog = { tiles: demand.tiles.map(({ tile, latitude, longitude, zoom }) =>
          ({ key: tile.key, latitude, longitude, zoom, file: `tiles/${zoom}/${tile.x}/${tile.y}.png` })) };
        const fine = planPlanetDetail(parent, view, catalog);
        if (!fine) continue;
        // Fold lower WorldCover membership into the regional key (via /layers/) so
        // same fine-window identity can still publish when base await-stream→ready.
        const fineRoot = `${provider.id}/${fine.key}`;
        const baseRef = base?.key ? String(base.key).replace(/\/partial$/, '') : '';
        const key = baseRef ? `${fineRoot}/layers/${baseRef}` : fineRoot;
        const parents = [...(base?.tiles || [])].filter(item =>
          item.tile.bounds.latMin < fine.bounds.latMax && item.tile.bounds.latMax > fine.bounds.latMin
          && item.tile.bounds.lonMin < fine.bounds.lonMax && item.tile.bounds.lonMax > fine.bounds.lonMin)
          .sort((a, b) => b.tile.zoom - a.tile.zoom).slice(0, 8 - fine.tiles.length)
          .sort((a, b) => a.tile.zoom - b.tile.zoom);
        const blocked = source.blocked(key);
        const children = blocked ? fine.tiles.filter(item => source.has(item.tile.key)) : fine.tiles;
        if (blocked && !children.length) {
          fresh = base;
          break;
        }
        fresh = { ...fine, key: blocked ? `${key}/partial` : key, regional: true, blocked,
          source: regional.source, expectedLayerCount: parents.length + fine.tiles.length,
          fallbackPlan: base && { ...base, tiles: parents },
          tiles: [...parents.map(item => ({ ...item, fallback: true })), ...children] };
        break;
      }
      if (!fresh) fresh = base;
      const regionalFailKey = stickyRegional
        ? String(stickyRegional.key || '').replace(/\/partial$/, '')
        : '';
      const retained = retainPlanetDetailPlan(stickyRegional, parent, view, {
        fresh,
        failed: !!(regionalFailKey && source.blocked(regionalFailKey)),
      });
      // Geographic hysteresis retains the fine window; same identity must still
      // refresh identity-compatible WorldCover fallback when its key/membership moves.
      stickyRegional = retained && fresh?.regional
        && detailWindowIdentity(retained) === detailWindowIdentity(fresh)
        && retained.key !== fresh.key
        ? fresh
        : (retained || (fresh?.regional ? fresh : null));
      return stickyRegional || fresh;
    },
    async load(plan, signal, publishPartial) {
      if (!plan.regional) return fallback.load(plan, signal, publishPartial);
      const job = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(210000)]);
      let parents = [];
      if (plan.fallbackPlan?.tiles.length) {
        try { parents = await fallback.load(plan.fallbackPlan, job); }
        catch { job.throwIfAborted(); }
      }
      // Already verified global detail must not disappear behind a cold source cook.
      if (parents.length && publishPartial && !plan.blocked) { job.throwIfAborted(); await publishPartial(parents); }
      const result = await source.load({ key: plan.key, signal: job, cancelSignal: signal,
        tiles: plan.tiles.filter(item => !item.fallback),
        onProgress: publishPartial && (images => publishPartial([...parents, ...images])) });
      if (result.error && !parents.length && !result.images.length) throw result.error;
      return [...parents, ...result.images];
    },
    retry() {
      lifetime.signal.throwIfAborted();
      stickyRegional = null;
      source.retry();
      fallback.retry();
    },
    dispose() {
      stickyRegional = null;
      lifetime.abort(); fallback.dispose(); regional.dispose(); source.clear();
    },
    stats: () => {
      const state = source.stats(), fallbackState = fallback.stats(), regionalState = regional.stats();
      return { ...fallbackState, regionalUnavailable: state.unavailable,
        regionalFailures: state.failed, regionalReady: state.ready, regional: regionalState,
        ioPhase: regionalState.ioPhase || fallbackState.ioPhase };
    },
  };
}
