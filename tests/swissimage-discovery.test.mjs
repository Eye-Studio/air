import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverSwissimage } from '../tools/swissimage-discovery.mjs';

const endpoint =
  'https://data.geo.admin.ch/api/stac/v1/collections/ch.swisstopo.swissimage-dop10/items';
const bounds = { lonMin: 9.4999, latMin: 46.4999, lonMax: 9.5001, latMax: 46.5001 };
const jsonResponse = (body, options = {}) =>
  new Response(body, {
    ...options,
    headers: { 'content-type': 'application/geo+json', ...options.headers },
  });
function tile(year = 2025, cell = '2758-1151', bbox = [9.49, 46.49, 9.51, 46.51]) {
  const id = `swissimage-dop10_${year}_${cell}`;
  return {
    type: 'Feature',
    id,
    bbox,
    collection: 'ch.swisstopo.swissimage-dop10',
    properties: { datetime: `${year}-06-01T00:00:00Z` },
    assets: Object.fromEntries(
      [0.1, 2].map((gsd) => {
        const name = `${id}_${gsd}_2056.tif`;
        return [
          name,
          {
            href: `https://data.geo.admin.ch/ch.swisstopo.swissimage-dop10/${id}/${name}`,
            gsd,
            type: 'image/tiff; application=geotiff; profile=cloud-optimized',
          },
        ];
      }),
    ),
  };
}
function page(features = [], next, extra = {}) {
  return {
    type: 'FeatureCollection',
    features,
    links: next ? [{ rel: 'next', href: next }] : [],
    ...extra,
  };
}
function mockPages(pages) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, options });
    assert.ok(calls.length <= pages.length, 'unexpected request');
    return jsonResponse(JSON.stringify(pages[calls.length - 1]));
  };
  return { fetch, calls };
}

test('arbitrary in-area coordinates drive the request; outside area does no IO', async () => {
  for (const [lon, lat] of [
    [6.15, 46.2],
    [7.447, 46.948],
    [9.501, 46.502],
  ]) {
    const local = {
      lonMin: lon - 0.0001,
      lonMax: lon + 0.0001,
      latMin: lat - 0.0001,
      latMax: lat + 0.0001,
    };
    const mock = mockPages([
      page([tile(2025, '2758-1151', [lon - 0.01, lat - 0.01, lon + 0.01, lat + 0.01])]),
    ]);
    const result = await discoverSwissimage({ bounds: local, fetch: mock.fetch });
    assert.equal(result.items.length, 1);
    const url = new URL(mock.calls[0].url);
    assert.equal(
      url.searchParams.get('bbox'),
      [local.lonMin, local.latMin, local.lonMax, local.latMax].join(','),
    );
    assert.equal(url.searchParams.get('limit'), '4');
    assert.equal(mock.calls[0].options.redirect, 'error');
    assert.equal(mock.calls[0].options.method, 'GET');
    assert.equal(mock.calls[0].options.credentials, 'omit');
  }
  const result = await discoverSwissimage({
    bounds: { lonMin: 20, lonMax: 21, latMin: 10, latMax: 11 },
    fetch: () => assert.fail('IO'),
  });
  assert.deepEqual(result, {
    items: [],
    pages: 0,
    attribution: 'Federal Office of Topography swisstopo',
  });
});

test('newest year per cell, target asset selection and deterministic order across pages', async () => {
  for (const [target, expected] of [
    [0.01, 0.1],
    [0.1, 0.1],
    [1, 0.1],
    [2, 2],
    [10, 2],
  ]) {
    const mock = mockPages([
      page([tile(2022), tile(2025, '2759-1151')], `${endpoint}?cursor=two`),
      page([tile(2025), tile(2019, '2759-1151')]),
    ]);
    const result = await discoverSwissimage({
      bounds,
      targetResolutionMeters: target,
      fetch: mock.fetch,
    });
    assert.equal(result.pages, 2);
    assert.deepEqual(
      result.items.map((item) => item.id),
      ['swissimage-dop10_2025_2758-1151', 'swissimage-dop10_2025_2759-1151'],
    );
    assert.ok(
      result.items.every(
        (item) => item.resolution === expected && item.href.endsWith(`_${expected}_2056.tif`),
      ),
    );
    assert.deepEqual(result.items[0].bbox, [9.49, 46.49, 9.51, 46.51]);
    assert.equal(result.items[0].datetime, '2025-06-01T00:00:00Z');
  }
  const feature = tile();
  for (const asset of Object.values(feature.assets)) delete asset.gsd;
  assert.equal(
    (await discoverSwissimage({ bounds, fetch: mockPages([page([feature])]).fetch })).items[0]
      .resolution,
    0.1,
  );
  for (const available of [0.1, 2]) {
    const single = tile();
    single.assets = Object.fromEntries(
      Object.entries(single.assets).filter(([, asset]) => asset.gsd === available),
    );
    assert.equal(
      (
        await discoverSwissimage({
          bounds,
          targetResolutionMeters: 1,
          fetch: mockPages([page([single])]).fetch,
        })
      ).items[0].resolution,
      available,
    );
  }
});

test('finite ordered geographic bounds and target resolution are mandatory', async () => {
  for (const invalid of [
    undefined,
    {},
    { ...bounds, latMin: NaN },
    { ...bounds, lonMax: Infinity },
    { ...bounds, latMin: -91 },
    { ...bounds, lonMax: 181 },
    { ...bounds, lonMin: 10 },
    { ...bounds, latMin: 48 },
    { ...bounds, lonMin: '9' },
  ]) {
    await assert.rejects(
      discoverSwissimage({ bounds: invalid, fetch: () => assert.fail('IO') }),
      /bounds/,
    );
  }
  for (const target of [0, -1, NaN, Infinity, '1']) {
    await assert.rejects(
      discoverSwissimage({ bounds, targetResolutionMeters: target }),
      /resolution/,
    );
  }
});

test('page and unique kilometre-cell budgets fail explicitly without a ninth request', async () => {
  const full = Array.from({ length: 8 }, (_, i) => page([], `${endpoint}?cursor=${i + 1}`));
  const mock = mockPages(full);
  await assert.rejects(discoverSwissimage({ bounds, fetch: mock.fetch }), /Incomplete.*8-page/);
  assert.equal(mock.calls.length, 8);
  const complete = mockPages([...full.slice(0, 7), page()]);
  assert.equal((await discoverSwissimage({ bounds, fetch: complete.fetch })).pages, 8);
  const tiles = Array.from({ length: 17 }, (_, i) => tile(2025, `${2750 + i}-1151`));
  await assert.rejects(
    discoverSwissimage({ bounds, fetch: mockPages([page(tiles)]).fetch }),
    /16-source-tile/,
  );
  const versions = Array.from({ length: 17 }, (_, i) => tile(2000 + i));
  assert.equal(
    (await discoverSwissimage({ bounds, fetch: mockPages([page(versions)]).fetch })).items.length,
    1,
  );
});

test('streamed page byte cap and declared content length are enforced', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(256 * 1024 + 1));
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(
    discoverSwissimage({ bounds, fetch: async () => jsonResponse(body) }),
    /byte budget/,
  );
  assert.equal(cancelled, true);
  await assert.rejects(
    discoverSwissimage({
      bounds,
      fetch: async () => jsonResponse('{}', { headers: { 'content-length': '262145' } }),
    }),
    /byte budget/,
  );
  const json = JSON.stringify(page());
  const exact = json + ' '.repeat(256 * 1024 - Buffer.byteLength(json));
  const fetch = async () => jsonResponse(exact);
  assert.equal((await discoverSwissimage({ bounds, fetch })).pages, 1);
  let calls = 0;
  const total = await discoverSwissimage({
    bounds,
    fetch: async () => {
      const data = JSON.stringify(
        page([], ++calls < 8 ? `${endpoint}?cursor=${calls}` : undefined),
      );
      return jsonResponse(data + ' '.repeat(256 * 1024 - Buffer.byteLength(data)));
    },
  });
  assert.equal(total.pages, 8); // Exactly 2 MiB is allowed; page nine is never requested.
});

test('cancellation works before IO, during fetch, and during a stalled body', async () => {
  const before = new AbortController();
  before.abort();
  await assert.rejects(
    discoverSwissimage({ bounds, signal: before.signal, fetch: () => assert.fail('IO') }),
    { name: 'AbortError' },
  );
  const pending = new AbortController();
  const request = discoverSwissimage({
    bounds,
    signal: pending.signal,
    fetch: () => new Promise(() => {}),
  });
  pending.abort();
  await assert.rejects(request, { name: 'AbortError' });
  const during = new AbortController();
  let cancelled = false;
  const stalled = new ReadableStream({
    pull() {
      during.abort();
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(
    discoverSwissimage({ bounds, signal: during.signal, fetch: async () => jsonResponse(stalled) }),
    { name: 'AbortError' },
  );
  assert.equal(cancelled, true);
});

test('unsafe next URLs, non-GET, ambiguous links, and cycles are rejected', async () => {
  for (const href of [
    'http://data.geo.admin.ch' + new URL(endpoint).pathname,
    'https://evil.test/items',
    `${endpoint}/other`,
    `${endpoint}#secret`,
    `${endpoint}#`,
    endpoint.replace('https://', 'https://user:pass@'),
    endpoint.replace('https://', 'https://@'),
    `${endpoint}/../items`,
    endpoint.replace('/items', '/%69tems'),
    `https://data.geo.admin.ch:444${new URL(endpoint).pathname}`,
  ]) {
    const mock = mockPages([page([], href)]);
    await assert.rejects(discoverSwissimage({ bounds, fetch: mock.fetch }), /Unsafe/);
    assert.equal(mock.calls.length, 1);
  }
  await assert.rejects(
    discoverSwissimage({
      bounds,
      fetch: mockPages([
        page([], undefined, {
          links: [{ rel: 'next', href: endpoint, method: 'POST' }],
        }),
      ]).fetch,
    }),
    /non-GET/,
  );
  await assert.rejects(
    discoverSwissimage({
      bounds,
      fetch: mockPages([
        page([], undefined, {
          links: [
            { rel: 'next', href: endpoint },
            { rel: 'next', href: endpoint },
          ],
        }),
      ]).fetch,
    }),
    /Ambiguous/,
  );
  const initial = `${endpoint}?bbox=9.4999,46.4999,9.5001,46.5001&limit=4`;
  await assert.rejects(
    discoverSwissimage({ bounds, fetch: mockPages([page([], initial)]).fetch }),
    /cycle/,
  );
  const relative = mockPages([page([], '?cursor=2'), page()]);
  assert.equal((await discoverSwissimage({ bounds, fetch: relative.fetch })).pages, 2);
});

test('unsafe asset URLs and metadata are rejected, including unselected assets', async () => {
  const mutations = [
    (asset) => {
      asset.href = asset.href.replace('https:', 'http:');
    },
    (asset) => {
      asset.href = asset.href.replace('data.geo.admin.ch', 'evil.test');
    },
    (asset) => {
      asset.href = asset.href.replace('https://', 'https://user:pass@');
    },
    (asset) => {
      asset.href += '?token=x';
    },
    (asset) => {
      asset.href += '#x';
    },
    (asset) => {
      asset.href = asset.href.replace('_2056.tif', '_4326.tif');
    },
    (asset) => {
      asset.href = asset.href.replace('_2025_', '_2022_');
    },
    (asset) => {
      asset.href = asset.href.replace('.tif', '.png');
    },
    (asset) => {
      asset.href = asset.href.replace(
        '/swissimage-dop10_2025_',
        '/other/../swissimage-dop10_2025_',
      );
    },
    (asset) => {
      asset.type = 'image/tiff';
    },
    (asset) => {
      asset.gsd = 0.25;
    },
    (asset) => {
      asset['proj:epsg'] = 4326;
    },
  ];
  for (const mutate of mutations) {
    const feature = tile();
    mutate(Object.values(feature.assets)[1]);
    await assert.rejects(
      discoverSwissimage({ bounds, fetch: mockPages([page([feature])]).fetch }),
      /Unsafe|Asset|advertised/,
    );
  }
  for (const mutate of [
    (feature) => {
      feature.id = '../bad';
    },
    (feature) => {
      feature.bbox = [0, 0, Infinity, 1];
    },
    (feature) => {
      feature.properties.datetime = 'not a date';
    },
    (feature) => {
      feature.properties['proj:epsg'] = 4326;
    },
    (feature) => {
      feature.assets = {};
    },
  ]) {
    const feature = tile();
    mutate(feature);
    await assert.rejects(discoverSwissimage({ bounds, fetch: mockPages([page([feature])]).fetch }));
  }
});

test('HTTP, redirects, malformed JSON and conflicting duplicates never return partial results', async () => {
  for (const response of [
    jsonResponse('{}', { status: 503 }),
    jsonResponse('{'),
    jsonResponse('{}'),
  ]) {
    await assert.rejects(discoverSwissimage({ bounds, fetch: async () => response }));
  }
  await assert.rejects(
    discoverSwissimage({ bounds, fetch: async () => ({ ok: true, redirected: true }) }),
    /redirected/,
  );
  const duplicate = tile();
  duplicate.properties.datetime = '2025-07-01T00:00:00Z';
  await assert.rejects(
    discoverSwissimage({ bounds, fetch: mockPages([page([tile(), duplicate])]).fetch }),
    /Conflicting/,
  );
});
