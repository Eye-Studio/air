(function () {
  const TERRAIN_TILE_BASE = 'https://s3.amazonaws.com/elevation-tiles-prod';

  function tileToBounds(tile) {
    const n = 2 ** tile.z;
    const lonMin = tile.x / n * 360 - 180;
    const lonMax = (tile.x + 1) / n * 360 - 180;
    const latFromY = (y) => {
      const a = Math.PI * (1 - 2 * y / n);
      return Math.atan(Math.sinh(a)) * 180 / Math.PI;
    };
    const latMax = latFromY(tile.y);
    const latMin = latFromY(tile.y + 1);
    return { lonMin, lonMax, latMin, latMax };
  }

  function tilePixelForLatLon(lat, lon, tile) {
    const n = 2 ** tile.z;
    const worldX = ((lon + 180) / 360) * n;
    const latRad = lat * Math.PI / 180;
    const worldY = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) * n * 0.5;
    return {
      x: Math.max(0, Math.min(255, Math.floor((worldX - tile.x) * 256))),
      y: Math.max(0, Math.min(255, Math.floor((worldY - tile.y) * 256))),
    };
  }

  function decodeTerrarium(pixel) {
    return (pixel[0] * 256 + pixel[1] + pixel[2] / 256) - 32768;
  }

  async function imageBitmapToPixel(bitmap, x, y) {
    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(bitmap.width, bitmap.height)
      : document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(x, y, 1, 1).data;
  }

  class GoogleTerrainProviderLayer {
    constructor(layer) {
      this.layer = layer;
      this.inFlight = false;
      this.lastProbeMs = 0;
      this.objectUrl = '';
      this.terrariumUrl = '';
    }

    resetSession() {
      this.layer.lastSample = null;
      this.lastProbeMs = 0;
      if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
      if (this.terrariumUrl) URL.revokeObjectURL(this.terrariumUrl);
      this.objectUrl = '';
      this.terrariumUrl = '';
    }

    async fetchBitmap(url, label) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const image = typeof createImageBitmap === 'function' ? await createImageBitmap(blob) : null;
      return { objectUrl, image };
    }

    async loadTile(tile, lat, lon) {
      const tileKey = `${tile.z}/${tile.x}/${tile.y}`;
      if (this.layer.lastSample?.tileKey === tileKey && this.layer.lastSample?.image) {
        return this.layer.lastSample;
      }

      const normalUrl = `${TERRAIN_TILE_BASE}/normal/${tile.z}/${tile.x}/${tile.y}.png`;
      const terrariumTileUrl = `${TERRAIN_TILE_BASE}/terrarium/${tile.z}/${tile.x}/${tile.y}.png`;
      const normal = await this.fetchBitmap(normalUrl, 'Nextzen normal tile');
      const terrarium = await this.fetchBitmap(terrariumTileUrl, 'Nextzen terrarium tile');

      if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
      if (this.terrariumUrl) URL.revokeObjectURL(this.terrariumUrl);
      this.objectUrl = normal.objectUrl;
      this.terrariumUrl = terrarium.objectUrl;

      let elevation = null;
      if (terrarium.image) {
        const p = tilePixelForLatLon(lat, lon, tile);
        elevation = decodeTerrarium(await imageBitmapToPixel(terrarium.image, p.x, p.y));
      }

      return {
        provider: 'nextzen-terrain-tiles',
        tileKey,
        tileUrl: normalUrl,
        terrariumTileUrl,
        objectUrl: this.objectUrl,
        image: normal.image,
        elevation,
        bounds: tileToBounds(tile),
      };
    }

    async probe(camPos, nowMs, body) {
      if (!this.layer.enabled) {
        this.layer.status = 'off';
        return;
      }
      if (this.inFlight || (this.lastProbeMs > 0 && nowMs - this.lastProbeMs < 1200)) return;

      this.inFlight = true;
      this.lastProbeMs = nowMs;
      try {
        const { lat, lon } = window.EngineWorld.worldToGeodetic(camPos, body);
        const zoom = Math.max(2, Math.min(15, this.layer.zoom));
        const tile = window.EngineWorld.latLonToTile(lat, lon, zoom);
        this.layer.status = `Nextzen loading z${tile.z} ${tile.x}/${tile.y}...`;
        const tileData = await this.loadTile(tile, lat, lon);
        this.layer.lastSample = { lat, lon, tile, ...tileData };
        this.layer.status = `Nextzen tile z${tile.z} ${tile.x}/${tile.y}, relief ${
          tileData.elevation == null ? 'n/a' : window.EngineWorld.formatDistance(tileData.elevation)
        }`;
      } catch (err) {
        this.layer.status = err.message || 'Nextzen provider error';
      } finally {
        this.inFlight = false;
      }
    }
  }

  window.EngineProviders = window.EngineProviders || {};
  window.EngineProviders.NextzenTerrainProviderLayer = GoogleTerrainProviderLayer;
  window.EngineProviders.GoogleTerrainProviderLayer = GoogleTerrainProviderLayer;
})();
