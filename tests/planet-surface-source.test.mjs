import test from 'node:test';
import assert from 'node:assert/strict';
import {
  imageryTileAt, imageryTileUrl, imageryZoomForHeight,
  terrainTileAt, terrainTileUrl, SOURCE_METADATA,
} from '../engine/world/planet-surface-source.mjs';

test('imagery grid covers the whole planet with bounded immutable pole rows', () => {
  for (let zoom = 0; zoom <= 8; zoom++) {
    const rows = 2 ** zoom;
    const north = imageryTileAt(90, -180, zoom);
    const south = imageryTileAt(-90, 179.999999, zoom);
    assert.equal(north.y, 0);
    assert.equal(south.y, rows - 1);
    assert.equal(north.x, 0);
    assert.equal(south.x, 2 * rows - 1);
    assert.equal(north.bounds.latMax, 90);
    assert.equal(south.bounds.latMin, -90);
    assert.equal(north.bounds.lonMin, -180);
    assert.equal(south.bounds.lonMax, 180);
    assert.ok(Object.isFrozen(north));
    assert.ok(Object.isFrozen(north.bounds));
    assert.throws(() => { north.bounds.latMax = 0; }, TypeError);
  }
  assert.deepEqual(imageryTileAt(20, 30, 1), {
    zoom: 1, x: 2, y: 0, key: 'imagery/1/2/0',
    bounds: { latMin: 0, latMax: 90, lonMin: 0, lonMax: 90 },
  });
  assert.equal(imageryTileAt(-20, 30, 1).y, 1);
});

test('both grids wrap dateline and multiple revolutions without duplicate edge columns', () => {
  for (const locate of [imageryTileAt, terrainTileAt]) {
    for (const lon of [-900, -540, -180, 180, 540, 900]) {
      assert.deepEqual(locate(0, lon, 3), locate(0, -180, 3));
    }
    assert.deepEqual(locate(30, -330, 3), locate(30, 30, 3));
    assert.deepEqual(locate(30, 390, 3), locate(30, 30, 3));
    assert.equal(locate(0, -179.999, 3).x, 0);
    assert.ok(locate(0, 179.999, 3).x > 0);
    assert.ok(Number.isInteger(locate(0, Number.MAX_VALUE, 3).x));
  }
});

test('imagery neighboring tiles share exact edges at every supported zoom', () => {
  for (let zoom = 0; zoom <= 8; zoom++) {
    const rows = 2 ** zoom;
    const step = 180 / rows;
    for (let y = 0; y < rows; y++) {
      const tile = imageryTileAt(90 - (y + 0.5) * step, -180 + step / 2, zoom);
      assert.equal(tile.y, y);
      assert.equal(tile.bounds.latMax - tile.bounds.latMin, step);
      if (y + 1 < rows) {
        assert.equal(tile.bounds.latMin,
          imageryTileAt(90 - (y + 1.5) * step, -180, zoom).bounds.latMax);
      }
    }
  }
});

test('NASA WMS URL has exact layer, size, projection and longitude-first BBOX', () => {
  const tile = imageryTileAt(-20, 110, 2);
  const url = new URL(imageryTileUrl(tile));
  assert.equal(url.origin + url.pathname, 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    SERVICE: 'WMS', VERSION: '1.1.1', REQUEST: 'GetMap',
    LAYERS: 'BlueMarble_NextGeneration', STYLES: '', SRS: 'EPSG:4326',
    FORMAT: 'image/jpeg', WIDTH: '512', HEIGHT: '512', BBOX: '90,-45,135,0',
  });
  assert.equal(imageryTileUrl({ ...tile, bounds: { lonMin: 'injected' } }), imageryTileUrl(tile));
  assert.equal(new URL(imageryTileUrl(imageryTileAt(90, 180, 0))).searchParams.get('BBOX'), '-180,-90,0,90');
});

test('height selects bounded imagery LOD without claiming finer source resolution', () => {
  for (const [height, zoom] of [[-100, 7], [0, 7], [1000, 7], [156250, 7],
    [312500, 6], [625000, 5], [10000000, 1], [20000000, 0], [Number.MAX_VALUE, 0]]) {
    assert.equal(imageryZoomForHeight(height), zoom);
  }
  assert.equal(imageryZoomForHeight(312501), 5);
  assert.equal(SOURCE_METADATA.imagery.sourceResolutionMeters, 500);
});

test('terrain XYZ is north-first, bounded, and explicitly absent at polar latitudes', () => {
  assert.equal(terrainTileAt(0, 0).zoom, 14);
  assert.deepEqual(terrainTileAt(0, 0, 1), {
    zoom: 1, x: 1, y: 1, key: 'terrain/1/1/1',
    bounds: { latMin: -85.05112877980659, latMax: 0, lonMin: 0, lonMax: 180 },
  });
  for (let zoom = 0; zoom <= 15; zoom++) {
    const north = terrainTileAt(85.05112878, 0, zoom);
    const south = terrainTileAt(-85.05112878, 0, zoom);
    assert.equal(north.y, 0);
    assert.equal(south.y, 2 ** zoom - 1);
    assert.ok(Object.isFrozen(north));
    assert.ok(Object.isFrozen(north.bounds));
  }
  assert.ok(terrainTileAt(45, 0, 4).y < terrainTileAt(-45, 0, 4).y);
  for (const lat of [-90, -85.051128781, 85.051128781, 90]) {
    assert.equal(terrainTileAt(lat, 0), null);
  }
});

test('terrain uses exact public Terrarium URL, not color imagery or caller paths', () => {
  const tile = terrainTileAt(0, 0, 1);
  assert.equal(terrainTileUrl(tile), 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/1/1/1.png');
  assert.equal(terrainTileUrl({ zoom: 0, x: 0, y: 0, bounds: null }),
    'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/0/0/0.png');
  assert.throws(() => terrainTileUrl(imageryTileAt(0, -180, 1)), /key/);
  assert.throws(() => imageryTileUrl(tile), /key/);
  assert.equal(SOURCE_METADATA.terrain.kind, 'elevation');
  assert.equal(SOURCE_METADATA.imagery.kind, 'imagery');
  assert.equal(SOURCE_METADATA.terrain.colorSpace, 'numeric (not sRGB)');
  assert.equal(SOURCE_METADATA.terrain.sourceResolutionMeters, null);
  assert.match(SOURCE_METADATA.terrain.encoding, /32768/);
  for (const record of [SOURCE_METADATA, SOURCE_METADATA.imagery, SOURCE_METADATA.terrain]) {
    assert.ok(Object.isFrozen(record));
  }
  for (const source of Object.values(SOURCE_METADATA)) {
    assert.equal(new URL(source.attributionUrl).protocol, 'https:');
    assert.equal(new URL(source.licenseUrl).protocol, 'https:');
    assert.ok(source.coverage && source.limitations);
  }
});

test('coordinate and height inputs never coerce malformed or nonfinite values', () => {
  const invalid = [NaN, Infinity, -Infinity, '0', null, undefined, {}, [], true];
  for (const locate of [imageryTileAt, terrainTileAt]) {
    for (const value of invalid) {
      assert.throws(() => locate(value, 0, 1));
      assert.throws(() => locate(0, value, 1));
    }
    for (const lat of [-90.01, 90.01]) assert.throws(() => locate(lat, 0, 1));
    for (const zoom of [...invalid.filter(v => v !== undefined), -1, 16, 1.1]) {
      assert.throws(() => locate(0, 0, zoom));
    }
  }
  assert.throws(() => imageryTileAt(0, 0));
  assert.throws(() => imageryTileAt(0, 0, 9));
  assert.throws(() => terrainTileAt(90, 0, 16));
  for (const value of invalid) assert.throws(() => imageryZoomForHeight(value));
});

test('URL builders validate indices and keys before interpolation, ignoring supplied bounds', () => {
  for (const urlFor of [imageryTileUrl, terrainTileUrl]) {
    for (const tile of [null, undefined, [], '1/2/3', {},
      { zoom: '../x', x: 0, y: 0 }, { zoom: 1, x: '0', y: 0 },
      { zoom: 1, x: 0, y: NaN }, { zoom: 1, x: 0.5, y: 0 },
      { zoom: 1, x: -1, y: 0 }, { zoom: 1, x: 0, y: 2 },
      { zoom: 1, x: 4, y: 0 }, { zoom: 99, x: 0, y: 0 },
      { zoom: 0, x: 0, y: 0, key: '../../other' }]) {
      assert.throws(() => urlFor(tile));
    }
  }
  assert.throws(() => terrainTileUrl({ zoom: 0, x: 1, y: 0 }));
  assert.throws(() => imageryTileUrl({ zoom: 9, x: 0, y: 0 }));
  assert.throws(() => terrainTileUrl({ zoom: 16, x: 0, y: 0 }));
  assert.doesNotThrow(() => imageryTileUrl({ zoom: 0, x: 1, y: 0 }));
});
