import { createHash } from 'node:crypto';

const MAX_COUNT = 20000;
const hash = value => createHash('sha256').update(value).digest('hex');
const callers = ['SKY', 'surfaceSun', 'Expand', 'atmosphereSun', 'cameraSun'];

// Accept bounded plain JSON data only; accessors must not run during hashing.
function snapshot(value, budget = { nodes: 0 }, depth = 0) {
  if (++budget.nodes > 400000 || depth > 32) throw Error('Input budget exceeded');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object' || (!Array.isArray(value)
      && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw TypeError('Expected plain JSON data');
  }
  const out = Array.isArray(value) ? [] : {};
  const keys = Reflect.ownKeys(value);
  if (Array.isArray(value) && (value.length > 160000 || keys.length !== value.length + 1)) throw Error('Invalid array');
  for (const key of keys) {
    if (Array.isArray(value) && key === 'length') continue;
    if (typeof key !== 'string' || ['__proto__', 'constructor', 'prototype'].includes(key)) throw Error('Unsafe JSON key');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw Error('Expected data property');
    Object.defineProperty(out, key, { value: snapshot(descriptor.value, budget, depth + 1), enumerable: true });
  }
  return out;
}

function own(value, maxBytes) {
  const result = snapshot(value);
  if (Buffer.byteLength(JSON.stringify(result)) > maxBytes) throw Error('Input byte budget exceeded');
  return result;
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function analyzeParentCallerReport(reportInput, receiptInput, fixtureInput) {
  const receipt = own(receiptInput, 2 * 1024 * 1024);
  const fixture = own(fixtureInput, 8 * 1024 * 1024);
  const report = own(reportInput, 16 * 1024 * 1024);
  const count = receipt.count;
  if (receipt.schema !== 1 || !Number.isInteger(count) || count < 1 || count > MAX_COUNT
      || !Array.isArray(receipt.queries) || receipt.queries.length !== count
      || typeof receipt.scope !== 'string' || !receipt.scope.length) throw Error('Invalid receipt');
  if (fixture.schema !== 1 || typeof fixture.code !== 'string' || !fixture.code.length
      || typeof fixture.comparisonCode !== 'string' || !fixture.comparisonCode.length
      || Buffer.byteLength(fixture.code) > 2 * 1024 * 1024
      || Buffer.byteLength(fixture.comparisonCode) > 2 * 1024 * 1024
      || fixture.outputBytes !== count * 32 || fixture.completion?.strideWords !== 8
      || fixture.completion?.offsetWords !== 7 || fixture.completion?.value !== 1150959616) {
    throw Error('Invalid paired fixture');
  }
  for (const [key, content] of [['fixtureSHA256', JSON.stringify(fixture)],
    ['codeSHA256', fixture.code], ['comparisonCodeSHA256', fixture.comparisonCode]]) {
    if (typeof receipt[key] !== 'string' || !/^[a-f0-9]{64}$/.test(receipt[key])
        || receipt[key] !== hash(content)) throw Error(`Provenance mismatch: ${key}`);
  }
  if (report.schema !== 1 || report.status !== 'PASS' || !Array.isArray(report.errors)
      || report.errors.length || report.completionRecords !== count) throw Error('Incomplete GPU report');
  const scratch = new DataView(new ArrayBuffer(4));
  const readFloat = word => { scratch.setUint32(0, word, true); return scratch.getFloat32(0, true); };
  for (const name of ['words', 'comparisonWords']) {
    if (!Array.isArray(report[name]) || report[name].length !== count * 8
        || !report[name].every(word => Number.isInteger(word) && word >= 0 && word <= 0xffffffff)) {
      throw Error(`Invalid ${name}`);
    }
  }
  const byCaller = callers.map((name, caller) => ({ caller, name, count: 0, exactBodyWords: 0,
    changedBody: 0, gainedHit: 0, lostHit: 0, shiftedHit: 0, maximumDistanceDelta: 0 }));
  const changedQueries = [], seen = new Set();
  let maximumDistanceDelta = 0;
  for (let i = 0; i < count; i++) {
    const query = receipt.queries[i];
    if (!query || !Number.isInteger(query.caller) || query.caller < 0 || query.caller > 4
        || !Number.isInteger(query.index) || query.index < 0 || query.index >= 2 ** 24) throw Error('Invalid query identity');
    if (query.caller === 3) {
      if (!Number.isInteger(query.sampleIndex) || query.sampleIndex < 0 || query.sampleIndex > 11) {
        throw Error('Invalid atmosphere sample index');
      }
    } else if (Object.hasOwn(query, 'sampleIndex')) throw Error('Unexpected sample index');
    const identity = `${query.caller}:${query.index}:${query.caller === 3 ? query.sampleIndex : ''}`;
    if (seen.has(identity)) throw Error('Duplicate query identity');
    seen.add(identity);
    const aWords = report.words.slice(i * 8, i * 8 + 8);
    const bWords = report.comparisonWords.slice(i * 8, i * 8 + 8);
    const a = aWords.map(readFloat), b = bWords.map(readFloat);
    for (const row of [a, b]) {
      if (!row.every(Number.isFinite) || row[7] !== 1234 || row[4] !== query.caller
          || row[5] !== query.index || row[6] !== i || !(row[3] > 0)) throw Error(`Invalid row ${i}`);
      if ((row[0] < 0 && row[0] !== -1 && row[0] !== -2)
          || (row[2] < 0 && row[2] !== -1 && row[2] !== -2)) throw Error('Invalid distance sentinel');
      if (row[0] === -2 || row[2] === -2) {
        if (![1, 3].includes(query.caller) || row[0] !== -2 || row[2] !== -2 || row[1] !== 0) throw Error('Invalid inactive Sun');
      }
    }
    if (aWords[3] !== bWords[3] || (a[0] === -2) !== (b[0] === -2)) throw Error('Arm input alignment mismatch');
    const summary = byCaller[query.caller];
    summary.count++;
    const delta = Math.abs(a[0] - b[0]);
    maximumDistanceDelta = Math.max(maximumDistanceDelta, delta);
    summary.maximumDistanceDelta = Math.max(summary.maximumDistanceDelta, delta);
    if (aWords[0] === bWords[0]) summary.exactBodyWords++;
    else {
      summary.changedBody++;
      if (a[0] < 0 && b[0] >= 0) summary.gainedHit++;
      else if (a[0] >= 0 && b[0] < 0) summary.lostHit++;
      else if (a[0] >= 0 && b[0] >= 0) summary.shiftedHit++;
    }
    const changedWordIndices = aWords.flatMap((word, index) => word === bWords[index] ? [] : [index]);
    if (changedWordIndices.length) changedQueries.push({ queryIndex: i, caller: query.caller,
      sourceRecordIndex: query.index, ...(query.caller === 3 ? { sampleIndex: query.sampleIndex } : {}),
      baseline: a, candidate: b, baselineWords: aWords,
      candidateWords: bWords, changedWordIndices, distanceDelta: delta });
  }
  return freeze({ status: changedQueries.length ? 'CHANGED' : 'EXACT', runtimeAdmission: false,
    count, byCaller, maximumDistanceDelta, changedQueries,
    scope: 'Paired caller numeric observation only; changed outputs are not accepted geometry, timing, or FPS.',
    receiptScope: receipt.scope, fixtureSHA256: receipt.fixtureSHA256 });
}
