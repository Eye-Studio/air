import { buildSkyBodyQueryGather } from '../shaders/webgpu/sky-body-query-gather.mjs';
import { buildSkyVolumeQueryGather } from '../shaders/webgpu/sky-volume-query-gather.mjs';
import { buildSkyQueryColorStage } from '../shaders/webgpu/sky-query-color-stage.mjs';
import { buildResolvedSkySource } from '../shaders/webgpu/sky-query-resolved.mjs';

/** Rejected scheduling experiments: QA only, never ordinary renderer options. */
export function skyFirstQueryLayout(layout = 'interleaved') {
  if (!['interleaved', 'coherent', 'shared-sun'].includes(layout)) throw TypeError('Unknown first sky query layout');
  if (layout === 'shared-sun') return { layout, abiVersion: 4, singleSun: true,
    view: 'recordIndex', cameraSun: 'skyFirstAdmission.count / 2u',
    producerView: 'recordIndex', producerSun: 'bodyQueryAdmission.count / 2u', consumerSun: 'skyFirstAdmission.count / 2u' };
  return layout === 'interleaved'
    ? { layout, abiVersion: 2, view: 'recordIndex * 2u', cameraSun: 'recordIndex * 2u + 1u',
      producerView: 'recordIndex * 2u', producerSun: 'slot + 1u', consumerSun: 'firstSlot + 1u' }
    : { layout, abiVersion: 3, view: 'recordIndex', cameraSun: 'recordIndex + skyFirstAdmission.count / 2u',
      producerView: 'recordIndex', producerSun: 'slot + bodyQueryAdmission.count / 2u', consumerSun: 'firstSlot + skyFirstAdmission.count / 2u' };
}

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Sky layout candidate source contract changed: ${before}`);
  return source.replace(before, after);
}

function editFunction(source, selector, name, edit) {
  const original = selector.functionRange(source, name).text;
  return once(source, original, edit(original));
}

function resolvedAddresses(source, selector, addresses) {
  for (const name of ['bodyQueryIntegrateAtmosphereSegment', 'bodyQuerySkyColor']) {
    source = editFunction(source, selector, name, body => {
      body = once(body, 'skyFirstRoots[recordIndex * 2u]', `skyFirstRoots[${addresses.view}]`);
      return name === 'bodyQuerySkyColor'
        ? once(body, 'skyFirstRoots[recordIndex * 2u + 1u]', `skyFirstRoots[${addresses.cameraSun}]`) : body;
    });
  }
  return source;
}

export function buildSkyQueryLayoutCandidate(source, selector, groups, layout = 'interleaved') {
  const addresses = skyFirstQueryLayout(layout);
  const first = buildSkyBodyQueryGather(source, selector, groups);
  const volume = buildSkyVolumeQueryGather(source, selector, groups);
  const color = buildSkyQueryColorStage(source, selector, groups);
  let resolvedSource = buildResolvedSkySource(source, selector);
  if (layout === 'interleaved') return { first, volume, color, resolvedSource };

  first.code = editFunction(first.code, selector, first.entryPoint, body => {
    const sun = '  if (u.atmosphereParams.z > 0.5) {\n'
      + '    let up = normalize(pos - uBodyCenter());\n'
      + '    bodyQueries[slot + 1u].origin = pos + up * SURFACE_RAY_BIAS;\n'
      + '    bodyQueries[slot + 1u].direction = normalize(u.sunDirIntensity.xyz);\n'
      + '    bodyQueryReady[slot + 1u] = bodyQueryAdmission.tag;\n  }\n';
    let replacement = sun;
    for (let i = 0; i < 3; i++) replacement = replacement.replace('[slot + 1u]', `[${addresses.producerSun}]`);
    let earlySun = '';
    if (addresses.singleSun) {
      const origin = '  let localUp = normalize(uCamPos() - uBodyCenter());\n'
        + '  let pos = uCamPos() + localUp * SURFACE_RAY_BIAS;\n';
      if (body.split(origin).length !== 2) throw Error('Sky layout candidate canonical Sun origin changed');
      earlySun = once(replacement, '  if (u.atmosphereParams.z > 0.5) {\n',
        '  if (recordIndex == 0u && u.atmosphereParams.z > 0.5) {\n' + origin.replaceAll('  let ', '    let '));
      replacement = '';
    }
    body = once(body, sun, replacement);
    return once(body, '  let slot = recordIndex * 2u;\n',
      `  let slot = ${addresses.producerView};\n  if (${addresses.producerSun} >= count) { return; }\n${earlySun}`);
  });
  volume.code = editFunction(volume.code, selector, volume.entryPoint,
    body => once(body, 'let firstSlot = recordIndex * 2u;', `let firstSlot = ${addresses.view};`));
  color.code = resolvedAddresses(color.code, selector, addresses);
  color.code = editFunction(color.code, selector, color.entryPoint, body => {
    body = once(body, '  let firstSlot = recordIndex * 2u;\n',
      `  let firstSlot = ${addresses.view};\n  if (${addresses.consumerSun} >= min(skyFirstAdmission.count, arrayLength(&skyFirstRoots))) { return; }\n`);
    return once(body, 'skyFirstRoots[firstSlot + 1u]', `skyFirstRoots[${addresses.consumerSun}]`);
  });
  resolvedSource = resolvedAddresses(resolvedSource, selector, addresses);
  for (const stage of [first, volume, color]) stage.manifest = { ...stage.manifest, firstQueryLayout: layout };
  first.manifest.abiVersion = addresses.abiVersion;
  return { first, volume, color, resolvedSource };
}
