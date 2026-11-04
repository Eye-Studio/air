import { readFile, writeFile, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { buildSecondaryDomainFixture } from './stage-fine-parent-secondary-qa.mjs';
import { orderSecondaryRays } from './secondary-ray-order.mjs';
import { deriveSceneAbi } from '../native/tools/scene-abi.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const COUNT = 5052, STRIDE = 32, MARKER = 837891;
const histogram = [0, 0, 0, 1066, 0, 0, 0, 1111, 0, 0, 0, 1101, 20, 0, 1, 649,
  406, 0, 0, 0, 222, 0, 0, 0, 221, 0, 0, 0, 255, 0, 0, 0];
const orderingPins = Object.freeze({
  'rays-candidate.bin': '0f1ebdffeaf9113b727a57db480d65e3232f9f8de7b54c2d2be02e17a21b84a0',
  'new-to-original.bin': '8d53da8054d3da8cc596e050b3f8c697ccf151a8f95b23a84624e65a2cfe626f',
});

export function secondaryCaptureGeometry(uniforms, header) {
  if (!(uniforms instanceof Uint8Array) || uniforms.byteLength !== 496) throw Error('Uniform extent must be 496 bytes');
  const abi = deriveSceneAbi(header).structs.FrameUniforms;
  const offset = name => abi.members.find(m => m.name === name)?.offsetBytes / 4;
  if (abi.sizeBytes !== 496 || offset('camPosFov') !== 4
    || offset('bodyCenterRadius') !== 56 || offset('characterParams') !== 88) throw Error('Capture uniform ABI drift');
  for (const [accessor, expression] of Object.entries({ uCamPos: 'u.camPosFov.xyz',
    uBodyCenter: 'u.bodyCenterRadius.xyz', uCameraHeight: 'u.bodyCenterRadius.w' })) {
    const pattern = new RegExp(`fn ${accessor}\\(\\)\\s*->\\s*\\w+\\s*\\{\\s*return ${expression.replaceAll('.', '\\.')}\\s*;\\s*\\}`);
    if (!pattern.test(header)) throw Error(`Capture accessor ABI drift: ${accessor}`);
  }
  if (!header.includes("fn uGravityBodyRadius() -> f32 { ${worldGeometry ? 'return u.characterParams.y;' : 'return 0.0;'} }")) {
    throw Error('Capture radius accessor ABI drift');
  }
  const view = new DataView(uniforms.buffer, uniforms.byteOffset, uniforms.byteLength);
  const f = i => view.getFloat32(i * 4, true);
  const geometry = { cameraPosition: [f(4), f(5), f(6)], bodyCenter: [f(56), f(57), f(58)],
    cameraHeight: f(59), radius: f(89) };
  if (![...geometry.cameraPosition, ...geometry.bodyCenter, geometry.cameraHeight, geometry.radius].every(Number.isFinite)
    || geometry.cameraHeight <= 0 || geometry.radius <= 0) throw Error('Invalid capture geometry');
  return geometry;
}

export function validateSecondaryCoherenceOrdering(original, ordered) {
  if (!(original instanceof Uint8Array) || original.byteLength % STRIDE) throw Error('Ray input extent');
  const count = original.byteLength / STRIDE;
  const { orderedBytes, newToOriginal, originalToNew, keys, bucketCounts } = ordered;
  if (!(orderedBytes instanceof Uint8Array) || orderedBytes.byteLength !== original.byteLength
    || !(newToOriginal instanceof Uint32Array) || newToOriginal.length !== count
    || !(originalToNew instanceof Uint32Array) || originalToNew.length !== count
    || !(keys instanceof Uint8Array) || keys.length !== count
    || !(bucketCounts instanceof Uint32Array) || bucketCounts.length !== 32) throw Error('Ordering extent');
  const buffers = [original, orderedBytes, newToOriginal, originalToNew, keys, bucketCounts].map(a => a.buffer);
  if (new Set(buffers).size !== buffers.length) throw Error('Ordering buffers alias');
  const seen = new Uint8Array(count), actualHistogram = new Uint32Array(32);
  for (let next = 0; next < count; next++) {
    const index = newToOriginal[next];
    if (index >= count || seen[index] || originalToNew[index] !== next) throw Error('Ordering is not a bijection');
    seen[index] = 1;
    if (keys[index] >= 32) throw Error('Ordering key range');
    actualHistogram[keys[index]]++;
    if (next && (keys[newToOriginal[next - 1]] > keys[index]
      || (keys[newToOriginal[next - 1]] === keys[index] && newToOriginal[next - 1] > index))) throw Error('Ordering stability');
    for (let byte = 0; byte < STRIDE; byte++) {
      if (orderedBytes[next * STRIDE + byte] !== original[index * STRIDE + byte]) throw Error('Ray bytes changed');
    }
  }
  if (actualHistogram.some((n, i) => n !== bucketCounts[i])) throw Error('Ordering histogram differs');
  const map = Buffer.alloc(count * 4);
  for (let i = 0; i < count; i++) map.writeUInt32LE(newToOriginal[i], i * 4);
  return map;
}

function replaceOnce(source, anchor, replacement) {
  if (source.split(anchor).length !== 2) throw Error(`Canonical source anchor drift: ${anchor}`);
  return source.replace(anchor, replacement);
}

export function secondaryCoherenceSources(timing) {
  if (typeof timing !== 'string' || /secondaryQueries|secondaryDomainPaths|fineParentDomainTraceSample/.test(timing)) {
    throw Error('Expected uninstrumented canonical timing source');
  }
  const identity = `vec4u(id.x,${MARKER}u,0u,0u)`;
  const candidate = replaceOnce(timing, identity, `vec4u(id.x,${MARKER}u,1u,0u)`);
  const signature = 'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {';
  let numeric = 'var<private> secondaryQueries:u32;\n'
    + replaceOnce(timing, signature, signature + '\n secondaryQueries++;');
  numeric = replaceOnce(numeric, 'if(id.x>=arrayLength(&secondaryRays)){return;}',
    'if(id.x>=arrayLength(&secondaryRays)){return;}\n secondaryQueries=0u;');
  numeric = replaceOnce(numeric, identity, `vec4u(id.x,${MARKER}u,0u,secondaryQueries)`);
  return { 'control-timing.wgsl': timing, 'candidate-timing.wgsl': candidate,
    'control-numeric.wgsl': numeric,
    'candidate-numeric.wgsl': replaceOnce(numeric, `vec4u(id.x,${MARKER}u,0u,secondaryQueries)`,
      `vec4u(id.x,${MARKER}u,1u,secondaryQueries)`) };
}

export async function buildSecondaryCoherenceFixture(input) {
  if (!input || !path.isAbsolute(input)) throw Error('Absolute capture input required');
  const domain = await buildSecondaryDomainFixture(input);
  const uniforms = domain.files['uniforms.bin'], rays = domain.files['rays.bin'];
  const relief = domain.files['canonical.bin'];
  if (rays.byteLength !== COUNT * STRIDE || relief.byteLength % 4) throw Error('Capture input sizes');
  const header = await readFile(new URL('../shaders/webgpu/ray-header.js', import.meta.url), 'utf8');
  const geometry = secondaryCaptureGeometry(uniforms, header);
  const capturedRelief = await readFile(path.join(input, 'relief.bin'));
  if (sha(capturedRelief) !== domain.fixture.capturePins['relief.bin']
    || capturedRelief.byteLength !== relief.byteLength + 64 || capturedRelief.subarray(-64).some(n => n)) throw Error('Relief capture extent/pin');
  for (const [name, bytes] of [['uniforms.bin', uniforms], ['rays.bin', rays]]) {
    if (sha(bytes) !== domain.fixture.capturePins[name]) throw Error(`Capture pin: ${name}`);
  }
  const changes = domain.fixture.changedCanonicalWords;
  if (changes.length !== 1 || !Number.isSafeInteger(changes[0].index)
    || changes[0].index < 0 || changes[0].index >= relief.byteLength / 4) throw Error('Canonical bound change extent');
  const before = new DataView(capturedRelief.buffer, capturedRelief.byteOffset, relief.byteLength);
  const after = new DataView(relief.buffer, relief.byteOffset, relief.byteLength);
  const change = changes[0];
  if (before.getFloat32(change.index * 4, true) !== change.before
    || after.getFloat32(change.index * 4, true) !== change.after || !(change.after <= change.before)) throw Error('Canonical bound witness');
  for (let i = 0; i < relief.byteLength / 4; i++) {
    if (i !== change.index && before.getUint32(i * 4, true) !== after.getUint32(i * 4, true)) throw Error(`Non-bound canonical word changed: ${i}`);
  }
  const original = new Uint8Array(rays);
  const ordered = orderSecondaryRays(original, geometry);
  const map = validateSecondaryCoherenceOrdering(original, ordered);
  if (ordered.bucketCounts.some((n, i) => n !== histogram[i])) throw Error('Fixed bucket histogram differs');
  const files = { 'uniforms.bin': Buffer.from(uniforms), 'relief.bin': Buffer.from(relief),
    'rays-control.bin': Buffer.from(original), 'rays-candidate.bin': Buffer.from(ordered.orderedBytes),
    'new-to-original.bin': map, ...secondaryCoherenceSources(domain.files['canonical-timing.wgsl']) };
  for (const [name, pin] of Object.entries(orderingPins)) if (sha(files[name]) !== pin) throw Error(`Fixed ordering hash differs: ${name}`);
  return { files, fixture: { schema: 2, kind: 'secondary-coherence', count: COUNT, strideWords: 8,
    marker: MARKER, entryPoint: 'secondaryMain',
    gate: { allGeometryWordsExact: true, everyTimedDispatchChecked: true, minBatchMs: 2, maxCostRatio: 0.85 },
    capturePins: { ...domain.fixture.capturePins }, changedCanonicalWords: changes.map(c => ({ ...c })),
    uniformGeometry: geometry, bucketHistogram: [...ordered.bucketCounts], orderingPins: { ...orderingPins },
    uniformAbi: { source: 'shaders/webgpu/ray-header.js', sha256: sha(header), sizeBytes: 496,
      floatOffsets: { cameraPosition: [4, 5, 6], bodyCenter: [56, 57, 58], cameraHeight: 59, radius: 89 } },
    scope: 'Offline fixed-policy captured secondary ordering only; no GPU, FPS, renderer or native acceptance',
    files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha(bytes)])) } };
}

export async function stageSecondaryCoherenceFixture(input, destination, {hostDist=path.join(root,'dist')}={}) {
  if (!path.isAbsolute(hostDist)) throw Error('Absolute existing host dist required');
  const host=await realpath(hostDist),parent=path.join(host,'tests');
  if (![input, destination].every(p => p && path.isAbsolute(p))
    || path.resolve(path.dirname(destination)) !== path.resolve(parent)
    || !/^secondary-coherence-qa-[a-z0-9-]+$/.test(path.basename(destination))) {
    throw Error('Absolute capture input and NEW private tests/secondary-coherence-qa-* directory required');
  }
  const built = await buildSecondaryCoherenceFixture(input);
  const html = await readFile(new URL('../tests/secondary-coherence-gpu.html', import.meta.url));
  const runner = await readFile(new URL('../tests/helpers/captured-secondary-runner.mjs', import.meta.url));
  built.fixture.files['runner.mjs'] = sha(runner);
  await mkdir(parent,{recursive:true});
  if (path.relative(host,await realpath(parent))!=='tests') throw Error('Staging parent escapes host dist');
  await mkdir(destination);
  for (const [name, bytes] of Object.entries({ ...built.files, 'runner.mjs': runner, 'index.html': html })) {
    await writeFile(path.join(destination, name), bytes, { flag: 'wx' });
  }
  await writeFile(path.join(destination, 'fixture.json'), JSON.stringify(built.fixture), { flag: 'wx' });
  return built.fixture;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [input, destination, hostDist] = process.argv.slice(2);
  console.log(JSON.stringify(await stageSecondaryCoherenceFixture(input, destination,hostDist?{hostDist}:undefined)));
}
