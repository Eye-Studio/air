import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {liquidFilmNumericalCore,assembleSparseLiquidFilm} from '../engine/water/liquid-film-source.mjs';
const source=readFileSync(new URL('../shaders/compute/liquid-film.wgsl',import.meta.url),'utf8');
const field=readFileSync(new URL('../shaders/compute/liquid-sparse-film.wgsl',import.meta.url),'utf8');
const support=readFileSync(new URL('../shaders/compute/liquid-sparse-support.wgsl',import.meta.url),'utf8');
const surface=readFileSync(new URL('../shaders/compute/liquid-surface.wgsl',import.meta.url),'utf8');
test('film numerical assembly reuses compensated code with isolated names and no bindings',()=>{
  const core=liquidFilmNumericalCore(source);
  assert.match(core,/const FILM_PI: f32/);assert.match(core,/fn filmWideKernel\(/);
  assert.match(core,/struct FilmWideSample/);assert.match(core,/0xfffff000u/);
  assert.ok(!/\b(?:PI|wideFilm|wideAdd|wideMul|wideDiv|WideFilm)\b/.test(core));
  assert.ok(!/@group|@binding/.test(core));
  const assembled=assembleSparseLiquidFilm('// field',source,support,surface);
  assert.match(assembled,/\/\/ field/);
  assert.match(assembled,/fn sfSupportPlanarRange\(/);
  assert.equal((core.match(/fn filmWideKernel\(/g)??[]).length,1);
});
test('unexpected numerical boundary changes and attempted algorithm forks reject',()=>{
  for(const changed of [source+source,source.replace('fn workOk(','fn unknown('),
    source.replace('fn wideAdd(', 'fn unknown('),source.replace('fn wideMul(', 'fn unknown('),
    source.replace('struct WideFilm','struct Unknown'),source.replace('fn workOk(', '@group(0) var<storage> data: array<f32>;\nfn workOk(')]) {
    assert.throws(()=>liquidFilmNumericalCore(changed));
  }
  for(const body of ['fn filmWideKernel() {}','struct FilmWideSample {}','const FILM_PI: f32 = 3.0;']) {
    assert.throws(()=>assembleSparseLiquidFilm(body,source,support,surface),/redefine/);
  }
});
test('four sources are required and support transplants stay unique and namespaced',()=>{
  assert.throws(()=>assembleSparseLiquidFilm(field,source),TypeError);
  assert.throws(()=>assembleSparseLiquidFilm(field,source,support),TypeError);
  assert.throws(()=>assembleSparseLiquidFilm(field,source,'',surface),TypeError);
  const assembled=assembleSparseLiquidFilm(field,source,support,surface);
  for(const name of ['sfSupportFinite','sfSupportCoord','sfSupportLowerIndex','sfSupportTile','sfSupportPlanarRange',
    'surface_shift_jam','surface_outward_sum']) {
    assert.equal((assembled.match(new RegExp(`fn ${name}\\(`,'g'))??[]).length,1);
  }
  assert.ok(!/\bfn sp_planar_range\b/.test(assembled));
  assert.ok(!/\bsp\.metrics\b/.test(assembled));
  assert.match(assembled,/sf\.metric\.w/);
  assert.ok(!field.includes('fn sfSupportPlanarRange'));
  assert.match(field,/sfSupportPlanarRange\(/);
  assert.throws(()=>assembleSparseLiquidFilm('fn sfSupportTile() {}\n// field',source,support,surface),/redefine/);
  assert.throws(()=>assembleSparseLiquidFilm(field,source,support.replace('fn sp_planar_range(','fn unknown('),surface),/authoritative/);
  assert.throws(()=>assembleSparseLiquidFilm(field,source,support+support,surface),/authoritative/);
  assert.throws(()=>assembleSparseLiquidFilm('fn surface_outward_sum() {}\n// field',source,support,surface),/redefine/);
});
