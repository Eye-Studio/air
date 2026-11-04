import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as fineSampling from '../shaders/webgpu/fine-relief-lod-sampling.mjs';

const context = vm.createContext({});
vm.runInContext(readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8'), context);
const chunks = context.EngineShaderChunks.webgpuRay;
// Captured by executing the Git blob at a640c0790, before helper extraction.
const GLOBAL_EXPANSION_SHA256 = '9017bf42768730f0c9e5da4605a9645fb0365b4915dc4017394b4291fe45b97a';

function coarseFactory() {
  assert.equal(typeof chunks.createGlobalReliefCoarseHeightWGSL, 'function', 'coarse helper registry export');
  return chunks.createGlobalReliefCoarseHeightWGSL;
}

function geographicFactory() {
  assert.equal(typeof fineSampling.createFineReliefLodGeographicSamplingWGSL, 'function', 'geographic wrapper module export');
  return fineSampling.createFineReliefLodGeographicSamplingWGSL;
}

function functionBody(source, name) {
  const declaration = new RegExp(`\\bfn\\s+${name}\\s*\\([^)]*\\)\\s*->\\s*\\w+\\s*\\{`).exec(source);
  assert.ok(declaration, `missing WGSL function ${name}`);
  const start = declaration.index + declaration[0].length;
  let depth = 1;
  for (let i = start; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i);
  }
  assert.fail(`unterminated WGSL function ${name}`);
}

function assertBindingFree(source) {
  assert.doesNotMatch(source, /@(?:group|binding)\b|var\s*<\s*(?:storage|uniform)\b/);
}

function assertInputGuardBeforeParent(source, prefix, storageName) {
  const body = functionBody(source, `${prefix}GeographicSample`);
  const signature = new RegExp(`fn\\s+${prefix}GeographicSample\\s*\\(\\s*(\\w+)\\s*:\\s*vec2f\\s*\\)`);
  const parameter = signature.exec(source)?.[1];
  assert.ok(parameter, 'wrapper takes only normalized latitude/longitude, not a supplied parent');
  const firstReturn = body.indexOf('return vec2f(0.0);');
  assert.ok(firstReturn >= 0, 'invalid input/header returns an invalid sample');
  const guard = body.slice(0, firstReturn);
  for (const axis of ['x', 'y']) {
    assert.ok(guard.includes(`!${prefix}Finite(${parameter}.${axis})`), `finite ${axis} guard`);
  }
  assert.match(guard, new RegExp(`abs\\(${parameter}\\.x\\)\\s*>\\s*90\\.0`));
  assert.match(guard, new RegExp(`abs\\(${parameter}\\.y\\)\\s*>\\s*180\\.0`));
  assert.ok(guard.includes(`!${prefix}HeaderOk()`), 'full v5 header validation precedes parent access');
  assert.doesNotMatch(guard, new RegExp(`\\b${storageName}\\s*\\[`), 'no direct parent/header loads before validation');
  const parentCalls = [...body.matchAll(/\b(\w+CoarseHeight)\s*\(/g)];
  assert.equal(parentCalls.length, 1, 'one canonical coarse parent evaluation');
  assert.ok(parentCalls[0].index > firstReturn, 'parent evaluation follows rejection guard');
  assert.match(body.slice(parentCalls[0].index), new RegExp(`CoarseHeight\\(${parameter}\\.x,\\s*${parameter}\\.y\\)`));
  assert.ok(body.indexOf(`${prefix}Sample(`) > parentCalls[0].index, 'validated parent feeds existing fine sampler');
}

test('legacy global relief expansion remains byte-identical to a640c0790', () => {
  const source = chunks.createGlobalReliefWGSL();
  assert.equal(Buffer.byteLength(source), 28197);
  assert.equal(createHash('sha256').update(source).digest('hex'), GLOBAL_EXPANSION_SHA256);
});

test('coarse helper defaults reproduce the exact legacy function bodies', () => {
  const source = coarseFactory()();
  const legacy = chunks.createGlobalReliefWGSL();
  assertBindingFree(source);
  for (const name of ['globalReliefWrapX', 'globalReliefTexel', 'globalReliefCoarseHeight']) {
    assert.equal(functionBody(source, name), functionBody(legacy, name), name);
  }
});

test('coarse helper custom symbols are binding-free and independent of global relief', () => {
  const source = coarseFactory()({ storageName: 'terrainWords', prefix: 'parentGrid', readFunction: 'readTerrain', headerExpression: 'PARENT_HEADER' });
  assertBindingFree(source);
  assert.doesNotMatch(source, /globalRelief|GLOBAL_RELIEF/);
  assert.match(source, /terrainWords\[2\]/);
  assert.match(source, /terrainWords\[3\]/);
  assert.match(source, /terrainWords\[7\]/);
  assert.match(source, /terrainWords\[8\]/);
  assert.match(source, /readTerrain\(PARENT_HEADER\s*\+/);
  const declarations = [...source.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(match => match[1]);
  assert.deepEqual(declarations.sort(), ['parentGridCoarseHeight', 'parentGridTexel', 'parentGridWrapX'].sort());
  const allowedCalls = new Set([...declarations, 'readTerrain', 'clamp', 'floor', 'min', 'i32', 'f32']);
  const uncommented = source.replace(/\/\/[^\n]*/g, '');
  for (const [, name] of uncommented.matchAll(/\b(\w+)\s*\(/g)) {
    assert.ok(allowedCalls.has(name) || ['if', 'return'].includes(name), `unexpected dependency ${name}`);
  }
  assert.match(coarseFactory()({ headerExpression: '16' }), /globalReliefReadElev\(16\s*\+/);
});

test('coarse helper rejects identifier and header-expression source injection', () => {
  const create = coarseFactory();
  for (const key of ['storageName', 'prefix', 'readFunction']) {
    for (const value of ['', '0name', 'x;bad', 'x.y', 'x[0]', 'x\n', 'x\nfn injected()', {}, null, 16]) {
      assert.throws(() => create({ [key]: value }), undefined, `${key}: ${String(value)}`);
    }
  }
  for (const value of ['', '16u', '-1', '1.0', '16 + 1', 'x.y', 'x[0]', 'x;bad', 'x\n', {}, null, 16]) {
    assert.throws(() => create({ headerExpression: value }), undefined, `headerExpression: ${String(value)}`);
  }
  for (const value of ['HEADER', 'header_16', '0', '16']) {
    assert.equal(typeof create({ headerExpression: value }), 'string');
  }
});

test('geographic wrapper includes canonical parent and retains normalized-input/header guards', () => {
  const source = geographicFactory()();
  assertBindingFree(source);
  assertInputGuardBeforeParent(source, 'fineLod', 'globalRelief');
  const original = fineSampling.createFineReliefLodSamplingWGSL();
  assert.equal(functionBody(source, 'fineLodHeaderOk'), functionBody(original, 'fineLodHeaderOk'));
  assert.equal(functionBody(source, 'fineLodSample'), functionBody(original, 'fineLodSample'));
  const parent = coarseFactory()({ prefix: 'fineLodParent', readFunction: 'fineLodParentRead', headerExpression: '16' });
  assert.ok(source.includes(parent), 'wrapper embeds shared coarse helper, not a copied implementation');
  const body = functionBody(source, 'fineLodGeographicSample');
  assert.ok(body.includes('!fineLodFinite(parent)'), 'non-finite parent produces an invalid sample');
});

test('geographic wrapper custom symbols do not leak global relief names', () => {
  const source = geographicFactory()({ storageName: 'terrainWords', prefix: 'renderLod' });
  assertBindingFree(source);
  assert.doesNotMatch(source, /globalRelief|GLOBAL_RELIEF/);
  assertInputGuardBeforeParent(source, 'renderLod', 'terrainWords');
  for (const key of ['storageName', 'prefix']) {
    for (const value of ['', 'x;bad', '0name', {}, null, '_reserved']) {
      assert.throws(() => geographicFactory()({ [key]: value }), undefined, `${key}: ${String(value)}`);
    }
  }
});
