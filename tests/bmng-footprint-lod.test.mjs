import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  bmngAdjacentBlendBandMeters,
  bmngCrossBlendInterior,
  bmngFootprintAtCrossWeight,
  bmngFootprintMetersAtZoom,
  bmngIndexedImageryDemandZoom,
  bmngNearPublishedPostingHold,
  bmngPostingIntervalMeters,
  BMNG_POSTING_DEADBAND_LOG2,
  bmngReversibleCrossLevelWeight,
} from '../engine/world/bmng-footprint-lod.mjs';
import { imageryZoomForHeight } from '../engine/world/planet-surface-source.mjs';

const RADIUS = 6_371_000;

function loadTexturesWeight() {
  const source = readFileSync(new URL('../rhi/webgpu-textures.js', import.meta.url), 'utf8');
  const start = source.indexOf('function reversibleCrossLevelWeight');
  const end = source.indexOf('\n  async function generateLabMipChains', start);
  const context = { Math, Number };
  vm.runInContext(`${source.slice(start, end)};weight = reversibleCrossLevelWeight;`, vm.createContext(context));
  return context.weight;
}

test('posting band metres match RHI bmng endpoints at zoom 7 and 6', () => {
  const posting = bmngPostingIntervalMeters(RADIUS);
  const z7 = bmngFootprintMetersAtZoom(RADIUS, 7);
  const z6 = bmngFootprintMetersAtZoom(RADIUS, 6);
  assert.ok(Math.abs(z7 - posting / 128) < 0.01);
  assert.ok(Math.abs(z6 - posting / 64) < 0.01);
  const band76 = bmngAdjacentBlendBandMeters(RADIUS, 7, 6);
  assert.ok(Math.abs(band76.footFiner - z7) < 0.01);
  assert.ok(Math.abs(band76.footCoarser - z6) < 0.01);
  assert.ok(Math.abs(band76.footFiner - 305.3) < 1);
  assert.ok(Math.abs(band76.footCoarser - 610.6) < 2);
});

test('reversible weight matches packaged RHI helper at band edges', () => {
  const rhiWeight = loadTexturesWeight();
  const { footFiner, footCoarser } = bmngAdjacentBlendBandMeters(RADIUS, 7, 6);
  for (const [foot, expect] of [[footFiner, 0], [footCoarser, 1]]) {
    const world = bmngReversibleCrossLevelWeight(foot, RADIUS, 7, 6);
    const rhi = rhiWeight(foot, RADIUS, 7, 6);
    assert.ok(Math.abs(world - expect) < 1e-5, `world weight ${world}`);
    assert.ok(Math.abs(rhi - expect) < 1e-5, `rhi weight ${rhi}`);
    assert.ok(Math.abs(world - rhi) < 1e-12);
  }
});

test('indexed demand skips cross-blend when footprint is past the leading coarser edge', () => {
  const { footCoarser } = bmngAdjacentBlendBandMeters(RADIUS, 7, 6);
  const footprintPastBand = footCoarser * 2;
  const zoom = bmngIndexedImageryDemandZoom({
    heightMeters: 170_000,
    nadirFootprintMeters: footprintPastBand,
    bodyRadiusMeters: RADIUS,
    publishedZoom: 7,
  });
  assert.equal(zoom, 6);
  const weight = bmngReversibleCrossLevelWeight(footprintPastBand, RADIUS, 7, 6);
  assert.equal(bmngCrossBlendInterior(weight), false);
});

test('indexed demand requests coarser cross at published z7 geometric middle', () => {
  const { footFiner, footCoarser } = bmngAdjacentBlendBandMeters(RADIUS, 7, 6);
  const interior = Math.sqrt(footFiner * footCoarser);
  assert.ok(Math.abs(interior - 431.909) < 0.02);
  assert.equal(bmngIndexedImageryDemandZoom({
    heightMeters: 200_000,
    nadirFootprintMeters: interior,
    bodyRadiusMeters: RADIUS,
    publishedZoom: 7,
  }), 6);
  const weight = bmngReversibleCrossLevelWeight(interior, RADIUS, 7, 6);
  assert.equal(bmngCrossBlendInterior(weight), true);
});

test('indexed demand requests finer cross at published z6 geometric middle', () => {
  const { footFiner, footCoarser } = bmngAdjacentBlendBandMeters(RADIUS, 7, 6);
  const interior = Math.sqrt(footFiner * footCoarser);
  assert.equal(bmngIndexedImageryDemandZoom({
    heightMeters: 40_000,
    nadirFootprintMeters: interior,
    bodyRadiusMeters: RADIUS,
    publishedZoom: 6,
  }), 7);
});

test('symmetric posting deadband holds published z6 near 610.5/611.2m', () => {
  const pubFoot = bmngFootprintMetersAtZoom(RADIUS, 6);
  for (const foot of [610.5, 611.2, pubFoot]) {
    assert.ok(bmngNearPublishedPostingHold(foot, pubFoot));
    assert.equal(bmngIndexedImageryDemandZoom({
      heightMeters: 80_000,
      nadirFootprintMeters: foot,
      bodyRadiusMeters: RADIUS,
      publishedZoom: 6,
    }), 6, `foot ${foot}m`);
  }
});

test('symmetric posting deadband holds published z7 near 305m after finer promotion', () => {
  const pubFoot = bmngFootprintMetersAtZoom(RADIUS, 7);
  const foot = pubFoot * (2 ** (BMNG_POSTING_DEADBAND_LOG2 * 0.5));
  assert.ok(bmngNearPublishedPostingHold(foot, pubFoot));
  assert.equal(bmngIndexedImageryDemandZoom({
    heightMeters: 20_000,
    nadirFootprintMeters: foot,
    bodyRadiusMeters: RADIUS,
    publishedZoom: 7,
  }), 7);
});

test('descent footprints 372m and 501m demand finer z7 from published z6', () => {
  for (const foot of [372, 501]) {
    assert.equal(bmngIndexedImageryDemandZoom({
      heightMeters: 30_000,
      nadirFootprintMeters: foot,
      bodyRadiusMeters: RADIUS,
      publishedZoom: 6,
    }), 7, `foot ${foot}m`);
    const weight = bmngReversibleCrossLevelWeight(foot, RADIUS, 6, 7);
    assert.equal(bmngCrossBlendInterior(weight), true);
  }
});

test('ascent past published z6 posting at 658m demands coarser z5', () => {
  assert.equal(bmngIndexedImageryDemandZoom({
    heightMeters: 90_000,
    nadirFootprintMeters: 658,
    bodyRadiusMeters: RADIUS,
    publishedZoom: 6,
  }), 5);
});

test('QA route footprints ~372m and ~501m admit z6 standby from published z7', () => {
  for (const foot of [372, 501]) {
    const zoom = bmngIndexedImageryDemandZoom({
      heightMeters: 26_000,
      nadirFootprintMeters: foot,
      bodyRadiusMeters: RADIUS,
      publishedZoom: 7,
    });
    assert.equal(zoom, 6, `foot ${foot}m`);
    const weight = bmngReversibleCrossLevelWeight(foot, RADIUS, 7, 6);
    assert.equal(bmngCrossBlendInterior(weight), true);
  }
});

test('flag-off path uses height closure only', () => {
  assert.equal(bmngIndexedImageryDemandZoom({
    heightMeters: 170_000,
    nadirFootprintMeters: 0,
    bodyRadiusMeters: RADIUS,
    publishedZoom: 7,
  }), imageryZoomForHeight(170_000));
});

test('invalid footprint inputs stay finite and never NaN', () => {
  for (const footprint of [NaN, -1, 0]) {
    const zoom = bmngIndexedImageryDemandZoom({
      heightMeters: 120_000,
      nadirFootprintMeters: footprint,
      bodyRadiusMeters: RADIUS,
      publishedZoom: 6,
    });
    assert.ok(Number.isInteger(zoom) && zoom >= 1 && zoom <= 7);
  }
  assert.equal(bmngCrossBlendInterior(NaN), false);
});

test('finer reentry from published z6 at trailing finer edge', () => {
  const { footFiner } = bmngAdjacentBlendBandMeters(RADIUS, 7, 6);
  assert.equal(bmngIndexedImageryDemandZoom({
    heightMeters: 40_000,
    nadirFootprintMeters: footFiner * 0.5,
    bodyRadiusMeters: RADIUS,
    publishedZoom: 6,
  }), 7);
});

test('climb z7 to z6 interior weight near 0.285 and 0.714 stays cross-interior', () => {
  const { footFiner, footCoarser } = bmngAdjacentBlendBandMeters(RADIUS, 7, 6);
  for (const weight of [0.285, 0.714]) {
    const foot = bmngFootprintAtCrossWeight(RADIUS, 7, 6, weight);
    const demand = bmngIndexedImageryDemandZoom({
      heightMeters: 120_000,
      nadirFootprintMeters: foot,
      bodyRadiusMeters: RADIUS,
      publishedZoom: 7,
    });
    assert.equal(demand, 6);
    assert.equal(bmngCrossBlendInterior(bmngReversibleCrossLevelWeight(foot, RADIUS, 7, 6)), true);
  }
});