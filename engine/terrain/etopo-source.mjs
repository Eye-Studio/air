export const ETOPO60_SOURCE = Object.freeze({
  url: 'https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/60s/60s_surface_elev_gtif/ETOPO_2022_v1_60s_N90W180_surface.tif',
  file: 'ETOPO_2022_v1_60s_N90W180_surface.tif',
  sha256: '9d27d4b8ea8e76977e2988bca667d7c8fa68b927355feffcddd6b4875a7fd08e',
  bytes: 465969062, width: 21600, height: 10800,
  horizontalCrs: 4326, verticalCrs: 3855, verticalDatum: 'EGM2008',
  registration: 'pixel-area', tileColumns: 72, tileRows: 36,
});

export const ETOPO60_PACK = Object.freeze({
  manifestBytes: 433973,
  manifestSha256: 'd226a28249f8b763c1b38e84d71b6ed6f641fc99ff79ae040018f1f17da1b844',
  tileBytes: 364848, tileCount: 2592, bytes: 945686016,
});
