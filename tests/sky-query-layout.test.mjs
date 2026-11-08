// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { skyFirstQueryLayout, buildSkyQueryLayoutCandidate } from '../tools/sky-query-layout-candidate.mjs';
import { buildSkyBodyQueryGather } from '../shaders/webgpu/sky-body-query-gather.mjs';
import { buildSkyVolumeQueryGather } from '../shaders/webgpu/sky-volume-query-gather.mjs';
import { buildResolvedSkySource } from '../shaders/webgpu/sky-query-resolved.mjs';
import { buildSkyQueryColorStage } from '../shaders/webgpu/sky-query-color-stage.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const source = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
}).files['specular-solar-lighting.wgsl'];
const groups = Array.from({ length: 3 }, () => ({ entries: [] }));
for (const [, group, binding, qualifier] of source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?/g)) {
  groups[Number(group)].entries.push({ binding: Number(binding), visibility: 4,
    buffer: { type: qualifier?.includes('uniform') ? 'uniform' : qualifier?.includes('read_write') ? 'storage' : 'read-only-storage' } });
}
const groupSnapshot = structuredClone(groups);
const factories = [buildSkyBodyQueryGather, buildSkyVolumeQueryGather, buildSkyQueryColorStage];
const build = factory => factory(source, selector, groups);
const fn = (code, name) => selector.functionRange(code, name).text;
const layouts = ['interleaved', 'coherent', 'shared-sun'];
const candidates = Object.fromEntries(layouts.map(layout => [layout, buildSkyQueryLayoutCandidate(source, selector, groups, layout)]));
const stages = Object.fromEntries(layouts.map(layout => [layout,
  [candidates[layout].first, candidates[layout].volume, candidates[layout].color]]));
const entries = Object.fromEntries(layouts.map(layout => [layout, stages[layout].map(stage => fn(stage.code, stage.entryPoint))]));
const resolvedSkies = Object.fromEntries(layouts.map(layout => [layout, fn(stages[layout][2].code, 'bodyQuerySkyColor')]));
const expression = (text, pattern) => {
  const match = text.match(pattern);
  assert.ok(match, String(pattern));
  return match[1];
};

// Evaluate only the integer address grammar extracted from real generated WGSL.
// In particular, WGSL integer division truncates before the surrounding addition.
function evaluate(text, values) {
  const tokens = text.match(/[A-Za-z_]\w*(?:\.\w+)*|\d+u?|[+*/()]/g) ?? [];
  assert.equal(tokens.join(''), text.replace(/\s/g, ''));
  let offset = 0;
  const atom = () => {
    const token = tokens[offset++];
    if (token === '(') {
      const value = sum();
      assert.equal(tokens[offset++], ')');
      return value;
    }
    if (/^\d+u?$/.test(token)) return Number(token.replace(/u$/, ''));
    assert.ok(Object.hasOwn(values, token), `Unknown WGSL address token: ${token}`);
    return values[token];
  };
  const product = () => {
    let value = atom();
    while (tokens[offset] === '*' || tokens[offset] === '/') {
      const operator = tokens[offset++];
      const rhs = atom();
      value = operator === '*' ? value * rhs : Math.floor(value / rhs);
    }
    return value;
  };
  const sum = () => {
    let value = product();
    while (tokens[offset] === '+') { offset++; value += product(); }
    return value;
  };
  const result = sum();
  assert.equal(offset, tokens.length);
  return result;
}

function addresses(layout, recordIndex, count, admission = count) {
  const [producer, dependent, consumer] = entries[layout];
  const values = { recordIndex, count, 'skyFirstAdmission.count': admission, 'bodyQueryAdmission.count': admission };
  const slot = evaluate(expression(producer, /let slot = ([^;]+);/), values);
  const firstSlot = evaluate(expression(consumer, /let firstSlot = ([^;]+);/), values);
  const resolved = resolvedSkies[layout];
  return {
    view: slot,
    readyView: evaluate(expression(producer, /bodyQueryReady\[(slot)\] =/), { ...values, slot }),
    sun: evaluate(expression(producer, /bodyQueries\[([^\]]+)\]\.origin = pos \+ up/), { ...values, slot }),
    readySun: evaluate(expression(producer, /bodyQueryReady\[(?!slot\])([^\]]+)\] =/), { ...values, slot }),
    volumeView: evaluate(expression(dependent, /let firstSlot = ([^;]+);/), values),
    colorView: firstSlot,
    colorSun: evaluate(expression(consumer, /abs\(skyFirstRoots\[([^\]]+)\]\)/), { ...values, firstSlot }),
    cloneView: evaluate(expression(resolved, /let bodyBlockRay = skyFirstRoots\[([^\]]+)\]/), values),
    cloneSun: evaluate(expression(resolved, /scaleHeightForSun, skyFirstRoots\[([^\]]+)\]/), values),
  };
}

test('entry-v0 historical: layout enum is exact and fails closed without coercing objects, numbers or null', () => {
  assert.deepEqual(skyFirstQueryLayout(), skyFirstQueryLayout('interleaved'));
  for (const [layout, abiVersion] of [['interleaved', 2], ['coherent', 3], ['shared-sun', 4]]) {
    const contract = skyFirstQueryLayout(layout);
    assert.equal(contract.layout, layout);
    assert.equal(contract.abiVersion, abiVersion);
    for (const key of ['view', 'cameraSun', 'producerView', 'producerSun', 'consumerSun']) {
      assert.equal(typeof contract[key], 'string');
    }
    assert.deepEqual([contract.view, contract.cameraSun, contract.producerView, contract.producerSun, contract.consumerSun],
      layout === 'shared-sun'
        ? ['recordIndex', 'skyFirstAdmission.count / 2u', 'recordIndex',
          'bodyQueryAdmission.count / 2u', 'skyFirstAdmission.count / 2u']
        : layout === 'coherent'
        ? ['recordIndex', 'recordIndex + skyFirstAdmission.count / 2u', 'recordIndex',
          'slot + bodyQueryAdmission.count / 2u', 'firstSlot + skyFirstAdmission.count / 2u']
        : ['recordIndex * 2u', 'recordIndex * 2u + 1u', 'recordIndex * 2u', 'slot + 1u', 'firstSlot + 1u']);
  }
  for (const value of [null, 0, 1, NaN, Infinity, true, false, {}, [], ['coherent'],
    new String('coherent'), { toString: () => 'coherent' }, '', 'Coherent', 'coherent ', Symbol('coherent')]) {
    assert.throws(() => skyFirstQueryLayout(value), TypeError);
    assert.throws(() => buildSkyQueryLayoutCandidate(source, selector, groups, value), /Unknown first sky query layout/);
  }
});

for (const layout of ['interleaved', 'coherent']) {
  test(`${layout}: actual producer/consumer formulas are a bounded bijection for even and odd capacities`, () => {
    for (let capacity = 0; capacity <= 65; capacity++) {
      const n = Math.floor(capacity / 2);
      const occupied = new Set();
      for (let record = 0; record < n; record++) {
        const a = addresses(layout, record, capacity);
        const expectedView = layout === 'coherent' ? record : record * 2;
        const expectedSun = layout === 'coherent' ? n + record : record * 2 + 1;
        for (const key of ['view', 'readyView', 'volumeView', 'colorView', 'cloneView']) assert.equal(a[key], expectedView, key);
        for (const key of ['sun', 'readySun', 'colorSun', 'cloneSun']) assert.equal(a[key], expectedSun, key);
        for (const index of [a.view, a.sun]) {
          assert.ok(index >= 0 && index < capacity);
          assert.ok(!occupied.has(index), `${layout}/${capacity}/${index}`);
          occupied.add(index);
        }
      }
      assert.deepEqual([...occupied].sort((a, b) => a - b), Array.from({ length: n * 2 }, (_, i) => i));
    }
  });
}

test('entry-v0 historical: coherent tool candidates select exact view/Sun expressions and retain the generic ABI and twelve volume slots', () => {
  const [gather, volume, color] = stages.coherent;
  assert.equal(gather.manifest.abiVersion, 3);
  assert.equal(gather.manifest.queryStride, 32);
  assert.equal(gather.manifest.readinessStride, 4);
  assert.equal(gather.manifest.admissionBytes, 16);
  assert.equal(volume.manifest.slotsPerRecord, 12);
  assert.match(fn(gather.code, gather.entryPoint), /let slot = recordIndex;/);
  assert.match(fn(gather.code, gather.entryPoint), /bodyQueries\[slot \+ bodyQueryAdmission.count \/ 2u\]/);
  for (const stage of [volume, color]) assert.match(fn(stage.code, stage.entryPoint), /let firstSlot = recordIndex;/);
  assert.match(color.code, /skyFirstRoots\[firstSlot \+ skyFirstAdmission.count \/ 2u\]/);
  assert.match(color.code, /skyFirstRoots\[recordIndex \+ skyFirstAdmission.count \/ 2u\]/);
  for (let i = 0; i < factories.length; i++) {
    assert.equal(stages.coherent[i].manifest.firstQueryLayout, 'coherent');
    assert.deepEqual(stages.coherent[i].bindGroups, stages.interleaved[i].bindGroups);
  }
  assert.match(volume.code, /let slot = recordIndex \* 12u \+ u32\(i\);/);
  assert.match(color.code, /skyVolumeRoots\[recordIndex \* 12u \+ u32\(i\)\]/);
  assert.deepEqual(groups, groupSnapshot);
});

test('entry-v0 historical: coherent stage bytes differ only at declared addresses and explicit bounds guards', () => {
  const restore = code => code
    .replace('  if (slot + bodyQueryAdmission.count / 2u >= count) { return; }\n', '')
    .replace('  if (firstSlot + skyFirstAdmission.count / 2u >= min(skyFirstAdmission.count, arrayLength(&skyFirstRoots))) { return; }\n', '')
    .replaceAll('let slot = recordIndex;', 'let slot = recordIndex * 2u;')
    .replaceAll('let firstSlot = recordIndex;', 'let firstSlot = recordIndex * 2u;')
    .replaceAll('[slot + bodyQueryAdmission.count / 2u]', '[slot + 1u]')
    .replaceAll('[firstSlot + skyFirstAdmission.count / 2u]', '[firstSlot + 1u]')
    .replaceAll('[recordIndex + skyFirstAdmission.count / 2u]', '[recordIndex * 2u + 1u]')
    .replaceAll('skyFirstRoots[recordIndex]', 'skyFirstRoots[recordIndex * 2u]');
  for (let i = 0; i < factories.length; i++) assert.equal(restore(stages.coherent[i].code), stages.interleaved[i].code);
});

test('entry-v0 historical: generated readiness addresses and nonzero/current-generation guards are retained', () => {
  for (const layout of layouts) {
    const [gather, volume, color] = stages[layout];
    const producer = fn(gather.code, gather.entryPoint);
    assert.match(producer, /let count = min\(bodyQueryAdmission.count, min\(arrayLength\(&bodyQueries\), arrayLength\(&bodyQueryReady\)\)\);/);
    assert.ok(producer.indexOf('bodyQueryAdmission.tag == 0u') < producer.indexOf('bodyQueries[slot].origin'));
    const dependent = fn(volume.code, volume.entryPoint);
    for (const guard of ['bodyQueryAdmission.tag == 0u || skyFirstAdmission.tag == 0u',
      'skyFirstReady[firstSlot] != skyFirstAdmission.tag', '!(abs(viewRoot) <= 3.402823466e38)']) {
      assert.ok(dependent.includes(guard));
      assert.ok(dependent.indexOf(guard) < dependent.indexOf('bodyQueryReady[slot] = bodyQueryAdmission.tag;'));
    }
    assert.match(fn(color.code, color.entryPoint), /bodyQueryAdmission.tag == 0u \|\| skyFirstAdmission.tag == 0u/);
  }
});

for (const layout of ['coherent', 'shared-sun']) {
test(`${layout} clones restore byte-for-byte to canonical math after root/signature substitutions`, () => {
  const resolved = candidates[layout].resolvedSource;
  assert.equal(resolved.slice(0, source.length), source);
  const optical = fn(resolved, 'bodyQueryOpticalDepthToSun')
    .replace('fn bodyQueryOpticalDepthToSun(', 'fn opticalDepthToSun(')
    .replace(', blocked: f32)', ')')
    .replace(' -> f32 {\n', ' -> f32 {\n  let up = normalize(pos - uBodyCenter());\n  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);\n');
  assert.equal(optical, fn(source, 'opticalDepthToSun'));
  const integration = fn(resolved, 'bodyQueryIntegrateAtmosphereSegment')
    .replace('fn bodyQueryIntegrateAtmosphereSegment(', 'fn integrateAtmosphereSegment(')
    .replace(', recordIndex: u32)', ')')
    .replace('skyFirstRoots[recordIndex]', 'intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)')
    .replace('bodyQueryOpticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight, skyVolumeRoots[recordIndex * 12u + u32(i)])',
      'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)');
  assert.equal(integration, fn(source, 'integrateAtmosphereSegment'));
  const sky = fn(resolved, 'bodyQuerySkyColor')
    .replace('fn bodyQuerySkyColor(', 'fn getSkyColorInternal(')
    .replace(', recordIndex: u32)', ')')
    .replace('skyFirstRoots[recordIndex]', 'intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)')
    .replace(`bodyQueryOpticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun, skyFirstRoots[${layout === 'shared-sun' ? '' : 'recordIndex + '}skyFirstAdmission.count / 2u])`,
      'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)')
    .replace('bodyQueryIntegrateAtmosphereSegment(rd, bodyBlockRay, false, recordIndex)',
      'integrateAtmosphereSegment(rd, bodyBlockRay, false)');
  assert.equal(sky, fn(source, 'getSkyColorInternal'));
  for (const name of ['bodyQueryOpticalDepthToSun', 'bodyQueryIntegrateAtmosphereSegment', 'bodyQuerySkyColor']) {
    assert.equal(fn(stages[layout][2].code, name), fn(resolved, name));
  }
});
}

test('entry-v0 historical: default WGSL matches historical pre-layout control bytes without any local capture dependency', () => {
  // Generated with the same fixed source/options above and factories from
  // a23b76831b8e224f5cd5043daf2c8d30e80e01f3, before the layout option existed.
  const pins = [
    '26fed8014039e0474d24f29e0e4c5c29e276a6ddc3b851747a93ba76d363e700',
    '120dca52eb4e0f1d72f906e8f71cd11cdecf9eb1ea6cc97de79738dc75dae8ce',
    'd840eefec8c8cdcea2e268532861110a9d2657c27c193fb51d7dc19e6fe16287',
    '90d1aa65429ee795625be41e2a8079781f06cec49328628c83ef28aaa0d3c675',
  ];
  const defaults = factories.map(factory => build(factory));
  const codes = [...defaults.map(stage => stage.code), buildResolvedSkySource(source, selector)];
  for (let i = 0; i < codes.length; i++) assert.equal(createHash('sha256').update(codes[i]).digest('hex'), pins[i]);
  for (let i = 0; i < defaults.length; i++) assert.equal(defaults[i].code, stages.interleaved[i].code);
  assert.equal(defaults[0].manifest.abiVersion, 2);
  assert.equal(candidates.interleaved.resolvedSource, buildResolvedSkySource(source, selector));
});

test('entry-v0 historical: tool candidate SHA pins retain exact pre-removal factory variant source equality', () => {
  // Independently compared all eight complete strings with the option-bearing
  // shared factories before their removal, not just with the tool's own output.
  const pins = {
    coherent: [
      'e5eabf304d4de6672eb6539594f77ab9256872d77ef43af426b79bbd8f86c4fe',
      '7fec094c1fcbb3c2c24591a79d6938655a84ebed09b3a17bc77f10ef4266eb12',
      '11bb0eaa10d3ccc116d83ce8fa9bde086c8e49380c6280530636ccdaa7420b96',
      'dbfbab0c0187c2038611f4793421f7ca4ccfd7f00eabb136cae20a42a5957855',
    ],
    'shared-sun': [
      '84e31715b648bd9a9ac89cf057c1b9aa4c946d442add96553acd94a217d21afb',
      '7fec094c1fcbb3c2c24591a79d6938655a84ebed09b3a17bc77f10ef4266eb12',
      '66a85c28fedf226b3761e11919a89b617e697edc29a95fe23b9f1014492bc7c5',
      '42e8c2c8f36312e9d6c50271d4f75336eb9172bc4a00ed8e3b4a68006d8a3b6e',
    ],
  };
  for (const layout of ['coherent', 'shared-sun']) {
    const codes = [...stages[layout].map(stage => stage.code), candidates[layout].resolvedSource];
    assert.deepEqual(codes.map(code => createHash('sha256').update(code).digest('hex')), pins[layout]);
    for (const stage of stages[layout]) {
      for (const [, name] of selector.maskStageComments(stage.code).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
        if (selector.maskStageComments(source).match(new RegExp(`\\bfn ${name}\\s*\\(`))) {
          assert.equal(fn(stage.code, name), fn(source, name), `${layout}/${name}`);
        }
      }
    }
  }
});

test('entry-v0 historical: candidate transformations reject missing and ambiguous generated entry contracts', () => {
  for (const layout of ['coherent', 'shared-sun']) {
    for (const replacement of ['', 'let slot = recordIndex * 2u;\n  let slot = recordIndex * 2u;']) {
      const changedSelector = { ...selector };
      changedSelector.functionRange = (text, name) => {
        const range = selector.functionRange(text, name);
        return name === 'skyBodyQueryGatherMain'
          ? { ...range, text: range.text.replace('let slot = recordIndex * 2u;', replacement) } : range;
      };
      assert.throws(() => buildSkyQueryLayoutCandidate(source, changedSelector, groups, layout), /contract changed|Expected one|Missing/);
    }
  }
  assert.deepEqual(groups, groupSnapshot);
});

function capacityPredicates(layout, recordIndex, admission, queryLength, readyLength, rootLength) {
  const [producer, , consumer] = entries[layout];
  const count = Math.min(admission, queryLength, readyLength);
  const a = addresses(layout, recordIndex, count, admission);
  const values = { recordIndex, slot: a.view, firstSlot: a.colorView,
    'bodyQueryAdmission.count': admission, 'skyFirstAdmission.count': admission };
  const producerGuard = expression(producer, /if \(([^\n]+) >= count\) \{ return; \}/);
  const colorGuard = expression(consumer,
    /if \(([^\n]+) >= min\(skyFirstAdmission.count, arrayLength\(&skyFirstRoots\)\)\) \{ return; \}/);
  assert.ok(producer.indexOf(`if (${producerGuard} >= count)`)
    < producer.indexOf('bodyQueries['), 'producer guard must precede every query write');
  assert.ok(consumer.indexOf(`if (${colorGuard} >= min`)
    < consumer.indexOf('let viewRoot = skyFirstRoots['), 'color guard must precede every root read');
  return { a, producerAdmits: recordIndex < Math.floor(count / 2) && evaluate(producerGuard, values) < count,
    colorAdmits: recordIndex < Math.floor(Math.min(admission, rootLength) / 2)
      && evaluate(colorGuard, values) < Math.min(admission, rootLength) };
}

for (const layout of ['coherent', 'shared-sun']) {
  test(`${layout}: truncated capacities reject unsafe records without remapping any Sun address`, () => {
    for (let admission = 0; admission <= 17; admission++) {
      for (let queryLength = 0; queryLength <= admission + 1; queryLength++) {
        for (const readyLength of [0, Math.floor(admission / 2), admission, admission + 1]) {
          for (const rootLength of [0, Math.floor(admission / 2), admission, admission + 1]) {
            for (let recordIndex = 0; recordIndex <= Math.floor(admission / 2); recordIndex++) {
              const { a, producerAdmits, colorAdmits } = capacityPredicates(layout, recordIndex,
                admission, queryLength, readyLength, rootLength);
              assert.equal(a.sun, a.colorSun);
              assert.equal(a.sun, a.cloneSun);
              assert.equal(a.sun, a.readySun);
              if (producerAdmits) {
                for (const index of [a.view, a.sun]) assert.ok(index < queryLength && index < readyLength && index < admission);
              }
              if (colorAdmits) for (const index of [a.colorView, a.colorSun, a.cloneSun]) assert.ok(index < rootLength && index < admission);
            }
          }
        }
      }
    }
    // Original regressions: no reinterpretation of N when a backing buffer shrinks.
    const partial = capacityPredicates(layout, 0, 8, 6, 8, 8);
    assert.equal(partial.a.sun, 4);
    assert.equal(partial.a.colorSun, 4);
    assert.equal(capacityPredicates(layout, 0, 8, 4, 8, 8).producerAdmits, false);
    assert.equal(capacityPredicates(layout, 0, 8, 8, 8, 4).colorAdmits, false);
    if (layout === 'coherent') assert.equal(capacityPredicates(layout, 2, 8, 6, 8, 8).producerAdmits, false);
  });
}

test('entry-v0 historical: shared-sun has one canonical Sun writer before record-zero sky eligibility and all consumers agree', () => {
  assert.equal(stages['shared-sun'][0].manifest.abiVersion, 4);
  assert.equal(stages['shared-sun'][0].manifest.queryStride, 32);
  assert.equal(stages['shared-sun'][1].manifest.slotsPerRecord, 12);
  for (let i = 0; i < factories.length; i++) {
    assert.equal(stages['shared-sun'][i].manifest.firstQueryLayout, 'shared-sun');
    assert.deepEqual(stages['shared-sun'][i].bindGroups, stages.interleaved[i].bindGroups);
  }
  const [producer] = entries['shared-sun'];
  const sunBranch = 'if (recordIndex == 0u && u.atmosphereParams.z > 0.5) {';
  const start = producer.indexOf(sunBranch);
  assert.ok(start >= 0);
  const end = producer.indexOf('\n  }', start);
  const eligibility = producer.indexOf('if (specularStageRecords[recordIndex].isSpecular');
  assert.ok(end < eligibility);
  assert.ok(end < producer.indexOf('let leaf ='));
  assert.ok(end < producer.indexOf('if (!(leaf.hit.t < 0.0))'));
  const branch = producer.slice(start, end);
  assert.doesNotMatch(branch, /specularStageRecords|leaf\./);
  assert.match(branch, /let pos = uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS;/);
  assert.match(branch, /\.origin = pos \+ up \* SURFACE_RAY_BIAS;/);
  assert.match(branch, /\.direction = normalize\(u.sunDirIntensity.xyz\);/);
  assert.equal([...producer.matchAll(/bodyQueries\[[^\]]+\]\.origin = pos \+ up/g)].length, 1);
  for (let capacity = 2; capacity <= 65; capacity++) {
    const n = Math.floor(capacity / 2);
    const view = new Set(), sun = new Set(), writers = [];
    for (let record = 0; record < n; record++) {
      const a = addresses('shared-sun', record, capacity);
      for (const key of ['view', 'readyView', 'volumeView', 'colorView', 'cloneView']) assert.equal(a[key], record);
      for (const key of ['sun', 'readySun', 'colorSun', 'cloneSun']) assert.equal(a[key], n);
      view.add(a.view);
      sun.add(a.sun);
      if (record === 0) writers.push(record);
    }
    assert.equal(view.size, n);
    assert.deepEqual([...sun], [n]);
    assert.ok(!view.has(n));
    assert.deepEqual(writers, [0]);
  }
});
