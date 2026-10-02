(function () {
  /**
   * Host-independent numeric Terrarium tile sampler (CPU).
   * Half-pixel bilinear geographic sampling for forthcoming camera-driven
   * terrain streaming. No network, GPU, DOM, or permanent tile cache.
   *
   * Height metres: (R*256 + G + B/256) - 32768 from numeric RGB/RGBA8 bytes.
   */
  const TILE_SIZE = 256;
  const MERCATOR_MAX_LAT = 85.05112878;
  const MIN_ZOOM = 0;
  const MAX_ZOOM = 15;

  function fail(message, code) {
    const err = new Error(`EngineTerrariumSampler: ${message}`);
    if (code) err.code = code;
    throw err;
  }

  function finiteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be finite number`);
    return value;
  }

  function normalizeLongitude(lon) {
    const L = finiteNumber(lon, 'longitude');
    return ((((L % 360) + 540) % 360) - 180);
  }

  function validateMercatorLat(lat) {
    const L = finiteNumber(lat, 'latitude');
    if (Math.abs(L) > 90) fail('latitude must be within [-90, 90]');
    if (Math.abs(L) > MERCATOR_MAX_LAT) {
      fail(
        `latitude ${L} exceeds Web Mercator limit ±${MERCATOR_MAX_LAT} (no polar fabrication)`,
        'mercator-domain'
      );
    }
    return L;
  }

  function validateZoom(zoom) {
    const z = finiteNumber(zoom, 'zoom');
    if (!Number.isInteger(z) || z < MIN_ZOOM || z > MAX_ZOOM) {
      fail(`zoom must be an integer within [${MIN_ZOOM}, ${MAX_ZOOM}]`);
    }
    return z;
  }

  function mercatorX(lon) {
    return (normalizeLongitude(lon) + 180) / 360;
  }

  function mercatorY(lat) {
    const L = validateMercatorLat(lat);
    const s = Math.sin((L * Math.PI) / 180);
    const t = Math.max(-0.999999999999, Math.min(0.999999999999, s));
    return 0.5 - Math.log((1 + t) / (1 - t)) / (4 * Math.PI);
  }

  /** Continuous pixel coords; integer (px,py) is the sample at that pixel center. */
  function lonLatToContinuousPixel(lat, lon, zoom) {
    const z = validateZoom(zoom);
    validateMercatorLat(lat);
    const n = 2 ** z;
    return {
      fx: mercatorX(lon) * n * TILE_SIZE - 0.5,
      fy: mercatorY(lat) * n * TILE_SIZE - 0.5,
      n,
      zoom: z,
    };
  }

  /**
   * Resolve a global continuous pixel to tile + local pixel.
   * Longitude wraps; Y outside the Mercator pyramid returns null.
   */
  function resolvePixel(fx, fy, zoom) {
    finiteNumber(fx, 'pixel X');
    finiteNumber(fy, 'pixel Y');
    validateZoom(zoom);
    const n = 2 ** zoom;
    const globalX = Math.floor(fx);
    const globalY = Math.floor(fy);
    if (globalY < 0 || globalY >= n * TILE_SIZE) return null;
    let wrappedX = globalX % (n * TILE_SIZE);
    if (wrappedX < 0) wrappedX += n * TILE_SIZE;
    const tileX = Math.floor(wrappedX / TILE_SIZE);
    const tileY = Math.floor(globalY / TILE_SIZE);
    return {
      tileX,
      tileY,
      px: wrappedX - tileX * TILE_SIZE,
      py: globalY - tileY * TILE_SIZE,
    };
  }

  function decodeTerrariumPixel(r, g, b) {
    const R = finiteNumber(r, 'R');
    const G = finiteNumber(g, 'G');
    const B = finiteNumber(b, 'B');
    if (![R, G, B].every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) {
      fail('Terrarium channels must be integers 0..255');
    }
    return R * 256 + G + B / 256 - 32768;
  }

  function validateTile(tile, z, x, y) {
    if (!tile || typeof tile !== 'object') {
      fail(`getTile(${z}/${x}/${y}) returned non-object`);
    }
    const width = finiteNumber(tile.width, 'tile.width');
    const height = finiteNumber(tile.height, 'tile.height');
    const channels = finiteNumber(tile.channels, 'tile.channels');
    if (width !== TILE_SIZE || height !== TILE_SIZE) {
      fail(`tile ${z}/${x}/${y} must be ${TILE_SIZE}x${TILE_SIZE}, got ${width}x${height}`);
    }
    if (channels !== 3 && channels !== 4) {
      fail(`tile ${z}/${x}/${y} channels must be 3 or 4, got ${channels}`);
    }
    const data = tile.data;
    // Realm-safe check (vm / iframe / worker hosts may use another Uint8Array ctor).
    if (!ArrayBuffer.isView(data) || Object.prototype.toString.call(data) !== '[object Uint8Array]') {
      fail(`tile ${z}/${x}/${y} data must be Uint8Array`);
    }
    const need = width * height * channels;
    if (data.length !== need) {
      fail(`tile ${z}/${x}/${y} buffer length invalid (${data.length} != ${need})`);
    }
    return { width, height, channels, data };
  }

  function readHeight(tile, px, py) {
    const o = (py * TILE_SIZE + px) * tile.channels;
    return decodeTerrariumPixel(tile.data[o], tile.data[o + 1], tile.data[o + 2]);
  }

  function checkAbort(signal) {
    if (signal == null) return;
    if (typeof signal !== 'object') fail('signal must be an AbortSignal-like object');
    if (signal.aborted) {
      const reason = signal.reason;
      if (reason instanceof Error) throw reason;
      const err = new Error(reason != null ? String(reason) : 'aborted');
      err.name = 'AbortError';
      throw err;
    }
  }

  /**
   * @param {{ getTile: Function, zoom: number }} opts
   * @returns {{ sample: (args: {lat:number, lon:number, signal?:AbortSignal}) => Promise<number> }}
   */
  function create(opts) {
    if (!opts || typeof opts !== 'object') fail('create requires options object');
    if (typeof opts.getTile !== 'function') fail('getTile callback required');
    const zoom = validateZoom(opts.zoom);
    const getTile = opts.getTile;

    async function sample(args) {
      if (!args || typeof args !== 'object') fail('sample requires {lat, lon}');
      const signal = args.signal;
      checkAbort(signal);

      const lat = validateMercatorLat(args.lat);
      const lon = finiteNumber(args.lon, 'longitude');
      const pixel = lonLatToContinuousPixel(lat, lon, zoom);
      // Geographic round trips can land a few ulps beyond a pixel center.
      const snapCenter = (v) => Math.abs(v - Math.round(v)) < 1e-8 ? Math.round(v) : v;
      const fx = snapCenter(pixel.fx);
      const fy = snapCenter(pixel.fy);

      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;

      const corners = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ];
      const weights = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
      const locs = [];
      for (let i = 0; i < corners.length; i++) {
        const [dx, dy] = corners[i];
        if (weights[i] === 0) { locs.push(null); continue; }
        const loc = resolvePixel(x0 + dx, y0 + dy, zoom);
        if (!loc) {
          fail(
            'bilinear sample requires a pixel outside Web Mercator coverage',
            'mercator-domain'
          );
        }
        locs.push(loc);
      }

      // Per-call dedup only; no cross-sample cache.
      const tileCache = new Map();
      async function loadTile(tileX, tileY) {
        const key = `${tileX}/${tileY}`;
        if (tileCache.has(key)) return tileCache.get(key);
        checkAbort(signal);
        const promise = Promise.resolve()
          .then(() => {
            checkAbort(signal);
            return getTile({ z: zoom, x: tileX, y: tileY, signal });
          })
          .then((raw) => {
            checkAbort(signal);
            return validateTile(raw, zoom, tileX, tileY);
          });
        tileCache.set(key, promise);
        return promise;
      }

      const heights = [];
      for (const loc of locs) {
        if (!loc) { heights.push(0); continue; }
        const tile = await loadTile(loc.tileX, loc.tileY);
        const h = readHeight(tile, loc.px, loc.py);
        if (!Number.isFinite(h)) fail('decoded height is not finite');
        heights.push(h);
      }
      checkAbort(signal);

      const [h00, h10, h01, h11] = heights;
      return (
        h00 * (1 - tx) * (1 - ty)
        + h10 * tx * (1 - ty)
        + h01 * (1 - tx) * ty
        + h11 * tx * ty
      );
    }

    return { sample, zoom };
  }

  const api = {
    TILE_SIZE,
    MERCATOR_MAX_LAT,
    MIN_ZOOM,
    MAX_ZOOM,
    create,
    // Test/diagnostic helpers (pure math; no I/O).
    normalizeLongitude,
    lonLatToContinuousPixel,
    resolvePixel,
    decodeTerrariumPixel,
  };

  if (typeof window !== 'undefined') window.EngineTerrariumSampler = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
