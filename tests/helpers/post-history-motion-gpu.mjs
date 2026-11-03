// Stage flat beside the HTML and both unmodified production shader exports.
const W = 64, H = 16, N = W * H, ROW = W * 8;
const MAX_POST_DISPATCHES = 26;
const floatScratch = new Float32Array(1);
const wordScratch = new Uint32Array(floatScratch.buffer);
function half(value) {
  floatScratch[0] = value;
  const bits = wordScratch[0], sign = (bits >>> 16) & 0x8000;
  const exponent = ((bits >>> 23) & 255) - 127;
  const fraction = bits & 0x7fffff;
  if (exponent === 128) return sign | 0x7c00 | (fraction ? 0x200 : 0);
  if (exponent > 15) return sign | 0x7c00;
  if (exponent < -25) return sign;
  const significand = exponent < -14 ? fraction | 0x800000 : fraction;
  const shift = exponent < -14 ? -exponent - 1 : 13;
  let rounded = Math.floor(significand / 2 ** shift);
  const remainder = significand % 2 ** shift, midpoint = 2 ** (shift - 1);
  if (remainder > midpoint || (remainder === midpoint && (rounded & 1))) rounded++;
  return sign | (exponent < -14 ? rounded : ((exponent + 15) << 10) + rounded);
}
function decode(bits) {
  const sign = bits & 0x8000 ? -1 : 1, e = (bits >>> 10) & 31, f = bits & 1023;
  return sign * (e === 0 ? f * 2 ** -24 : e === 31 ? (f ? NaN : Infinity) : (1 + f / 1024) * 2 ** (e - 15));
}
function image(fn, width = W, height = H) {
  const bits = new Uint16Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bits.set(fn(x, y).map(half), (y * width + x) * 4);
  return bits;
}
const all = Array.from({ length: N }, (_, i) => i);
const bg = [.125, .125, .125, 1], poisonHistory = [2, 0, 0, 1];
const isBar = (x, y) => x >= 32 && x <= 33 && y >= 4 && y <= 11;
const isOccluder = x => x === 35 || x === 36;
const barPixels = all.filter(i => isBar(i % W, Math.floor(i / W)));
const occluders = all.filter(i => isOccluder(i % W));
function rgbDifferences(a, b, pixels = all) {
  let count = 0;
  for (const i of pixels) for (let c = 0; c < 3; c++) if (a[i * 4 + c] !== b[i * 4 + c]) count++;
  return count;
}
function alphaDifferences(a, pixels, alpha) {
  return pixels.filter(i => a[i * 4 + 3] !== half(alpha)).length;
}

const button = document.getElementById('run');
const report = document.getElementById('report');
button.addEventListener('click', async () => {
  button.disabled = true;
  const result = {
    scope: 'Bounded 64x16 production postMain, RGBA16F, 208B uniforms, 8 bindings, 4x1 tile inputs. Not ordinary rendering, game FPS, native parity or performance acceptance.',
    status: 'RUNNING', cases: [], errors: [], diagnostics: [],
    counts: { pipelines: 0, dispatches: 0, submissions: 0, readbacks: 0, resources: 0, assertions: 0, failures: 0 },
  };
  const resources = [];
  let device, destroying = false;
  const show = () => { report.textContent = JSON.stringify(result, null, 2); };
  const check = (record, name, condition, numbers = {}) => {
    result.counts.assertions++;
    record.checks.push({ name, status: condition ? 'PASS' : 'FAIL', ...numbers });
    if (!condition) { result.counts.failures++; result.errors.push(`${record.name}: ${name}`); }
  };
  async function scoped(label, action) {
    device.pushErrorScope('validation');
    try { return await action(); }
    finally {
      const error = await device.popErrorScope();
      if (error) { result.errors.push(`${label}: ${error.message}`); }
    }
  }
  function record(name) {
    const entry = { name, status: 'RUNNING', checks: [] };
    result.cases.push(entry); return entry;
  }
  function finish(entry) { entry.status = entry.checks.every(c => c.status === 'PASS') ? 'PASS' : 'FAIL'; show(); }
  try {
    show();
    if (location.protocol !== 'https:' || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) throw Error('Requires local loopback HTTPS.');
    if (!navigator.gpu) throw Error('WebGPU unavailable.');
    const sources = [];
    for (const name of ['baseline-post.wgsl', 'candidate-post.wgsl']) {
      const response = await fetch(new URL(`./${name}`, import.meta.url), { cache: 'no-store', redirect: 'error' });
      if (!response.ok) throw Error(`${name}: HTTP ${response.status}`);
      sources.push(await response.text());
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw Error('No WebGPU adapter.');
    result.adapter = adapter.info ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture, device: adapter.info.device, description: adapter.info.description } : null;
    device = await adapter.requestDevice();
    device.addEventListener('uncapturederror', event => { result.errors.push(`uncaptured: ${event.error.message}`); result.status = 'FAIL'; show(); });
    device.lost.then(info => {
      if (!destroying || info.reason !== 'destroyed') { result.errors.push(`device lost: ${info.reason}: ${info.message}`); result.status = 'FAIL'; show(); }
    });
    const pipelines = [];
    for (let i = 0; i < 2; i++) {
      await scoped(`pipeline ${i}`, async () => {
        const module = device.createShaderModule({ label: i ? 'candidate' : 'baseline', code: sources[i] });
        const info = await module.getCompilationInfo();
        const messages = Array.from(info.messages, m => ({ type: m.type, message: m.message, line: m.lineNum, column: m.linePos }));
        result.diagnostics.push({ shader: i ? 'candidate' : 'baseline', messages });
        for (const m of messages) if (m.type === 'error') result.errors.push(`shader ${i}:${m.line}:${m.column}: ${m.message}`);
        if (messages.some(m => m.type === 'error')) throw Error(`Shader ${i} compilation failed.`);
        pipelines.push(await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'postMain' } }));
        result.counts.pipelines++;
      });
    }
    const own = resource => { resources.push(resource); result.counts.resources++; return resource; };
    let source, focus, tile, alt, outputs, histories, uniform, readback, groups;
    await scoped('resources and bind groups', () => {
      const tex = (width = W, height = H) => own(device.createTexture({ size: [width, height], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
      source = tex(); focus = tex(); tile = tex(4, 1); alt = tex(4, 1);
      outputs = [tex(), tex()]; histories = [tex(), tex()];
      uniform = own(device.createBuffer({ size: 208, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
      readback = own(device.createBuffer({ size: ROW * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
      groups = pipelines.map((pipeline, i) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: source.createView() }, { binding: 1, resource: outputs[i].createView() },
        { binding: 2, resource: { buffer: uniform, size: 208 } },
        { binding: 3, resource: histories[i].createView() }, { binding: 4, resource: histories[i].createView() },
        { binding: 5, resource: focus.createView() }, { binding: 6, resource: tile.createView() }, { binding: 7, resource: alt.createView() },
      ] }));
    });
    const upload = (texture, bits, width = W, height = H) => device.queue.writeTexture({ texture }, bits, { bytesPerRow: width * 8 }, [width, height]);
    async function inputs(colors, focuses, tileVelocity = 0, resetHistory = true) {
      await scoped('input uploads', () => {
        upload(source, colors); upload(focus, focuses);
        upload(tile, image(() => [tileVelocity, 0, tileVelocity ? 2 : 0, tileVelocity], 4, 1), 4, 1);
        upload(alt, image(() => [0, 0, 0, 0], 4, 1), 4, 1);
        if (resetHistory) for (const history of histories) upload(history, image(() => poisonHistory));
      });
    }
    async function execute(index, alpha, mb, omit = false, options = {}) {
      return scoped(`execute ${index} alpha=${alpha} mb=${mb} omit=${omit}`, async () => {
        const params = new Float32Array(52);
        params.set([W, H]); params[8] = alpha; params[12] = mb; params[14] = 55; params[15] = -1;
        params.set([0, 0, 1], 20); params.set([1, 0, 0], 24); params.set([0, 1, 0], 28);
        params.set([0, 0, 1], 36); params.set([1, 0, 0], 40); params.set([0, 1, 0], 44);
        params.set([0, 0, W, H], 48);
        params[2] = options.mode ?? 0;
        params[3] = options.sharpness ?? 0;
        params[9] = options.resetAccum ?? 0;
        params[23] = options.coveragePhase ?? 0;
        device.queue.writeBuffer(uniform, 0, params);
        // Distinct poisons prove a missing producer cannot map an earlier success.
        upload(outputs[index], image(() => [9, 7, 5, 0]));
        device.queue.writeBuffer(readback, 0, new Uint16Array(N * 4).fill(0xdead));
        const encoder = device.createCommandEncoder();
        if (!omit) {
          if (result.counts.dispatches >= MAX_POST_DISPATCHES) throw Error('Dispatch bound exceeded.');
          const pass = encoder.beginComputePass(); pass.setPipeline(pipelines[index]); pass.setBindGroup(0, groups[index]);
          pass.dispatchWorkgroups(8, 2); pass.end(); result.counts.dispatches++;
        }
        encoder.copyTextureToBuffer({ texture: outputs[index] }, { buffer: readback, bytesPerRow: ROW }, [W, H]);
        device.queue.submit([encoder.finish()]); result.counts.submissions++;
        await readback.mapAsync(GPUMapMode.READ); result.counts.readbacks++;
        try { return new Uint16Array(readback.getMappedRange().slice(0)); }
        finally { readback.unmap(); }
      });
    }
    const constant = image(() => [.25, .5, .75, 1]);
    const mixedConstant = image(() => [1.125, .25, .375, 1]);
    for (const velocity of [4, 0, .005]) {
      const entry = record(`constant MB0 velocity=${velocity}px alpha=.5`);
      await inputs(constant, image(() => [0, 4, velocity, 0]));
      const old = await execute(0, .5, 0), next = await execute(1, .5, 0);
      const oldDiff = rgbDifferences(old, mixedConstant);
      const nextDiff = rgbDifferences(next, velocity === 4 ? constant : mixedConstant);
      const alphaDiff = alphaDifferences(next, all, velocity === 4 ? 0 : 1);
      check(entry, 'baseline temporal mix', oldDiff === 0, { rgbMismatches: oldDiff });
      check(entry, 'candidate exact RGB and history eligibility', nextDiff === 0 && alphaDiff === 0, { rgbMismatches: nextDiff, alphaMismatches: alphaDiff, pixels: N, representedVelocity: decode(half(velocity)), epsilonPx: .01 });
      finish(entry);
    }
    const colors = image((x, y) => isBar(x, y) ? [4, 4, 4, 1] : isOccluder(x) ? [.5, .25, .125, 1] : bg);
    const focuses = image((x, y) => [0, isBar(x, y) ? 2 : isOccluder(x) ? 1 : 4, isBar(x, y) ? 8 : 0, 0]);
    await inputs(colors, focuses, 8);
    const oldReference = await execute(0, 1, 1), reference = await execute(1, 1, 1);
    await scoped('copy actual first outputs into respective history', () => {
      const encoder = device.createCommandEncoder();
      for (let i = 0; i < 2; i++) encoder.copyTextureToTexture({ texture: outputs[i] }, { texture: histories[i] }, [W, H]);
      device.queue.submit([encoder.finish()]); result.counts.submissions++;
    });
    // Discover receivers from actual RGB change, not a CPU reconstruction/mask.
    const receivers = all.filter(i => !isBar(i % W, Math.floor(i / W)) && !isOccluder(i % W) && rgbDifferences(reference, colors, [i]) > 0);
    const movingAndReceiving = [...barPixels, ...receivers];
    const unaffected = all.filter(i => !isBar(i % W, Math.floor(i / W)) && rgbDifferences(reference, colors, [i]) === 0);
    const frame = record('MB1 alpha1 exact all-pixel RGB and occlusion');
    check(frame, 'all single-frame RGB bit-identical', rgbDifferences(oldReference, reference) === 0, { components: N * 3, rgbMismatches: rgbDifferences(oldReference, reference) });
    check(frame, 'moving bar and discovered receiving BG invalidate history', receivers.length > 0 && alphaDifferences(reference, movingAndReceiving, 0) === 0, { movingPixels: barPixels.length, receivingPixels: receivers.length, alphaMismatches: alphaDifferences(reference, movingAndReceiving, 0) });
    check(frame, 'near static occluder remains sharp and eligible', rgbDifferences(reference, colors, occluders) === 0 && alphaDifferences(reference, occluders, 1) === 0, { pixels: occluders.length, rgbMismatches: rgbDifferences(reference, colors, occluders), alphaMismatches: alphaDifferences(reference, occluders, 1) });
    check(frame, 'all unaffected static pixels remain history eligible', unaffected.length > 0 && alphaDifferences(reference, unaffected, 1) === 0, { pixels: unaffected.length, alphaMismatches: alphaDifferences(reference, unaffected, 1) });
    finish(frame);
    // First reveal uses the GPU histories above before replacing them with poison.
    await inputs(image(() => bg), image(() => [0, 4, 0, 0]), 0, false);
    const oldReveal = await execute(0, .5, 0), reveal = await execute(1, .5, 0);
    const clean = image(() => bg), revealCase = record('next actual static BG frame using copied GPU history');
    const trailPixels = receivers.filter(i => rgbDifferences(oldReveal, clean, [i]) > 0).length;
    check(revealCase, 'prior receiving pixels reveal clean BG, baseline trails', receivers.length > 0 && rgbDifferences(reveal, clean, receivers) === 0 && trailPixels === receivers.length, { receivingPixels: receivers.length, baselineTrailPixels: trailPixels, candidateRgbMismatches: rgbDifferences(reveal, clean, receivers) });
    finish(revealCase);
    await inputs(colors, focuses, 8);
    const oldTemporal = await execute(0, .5, 1), temporal = await execute(1, .5, 1);
    const temporalCase = record('same MB frame alpha.5 poison-red history');
    const expectedMix = image((x, y) => {
      const i = (y * W + x) * 4;
      return [0, 1, 2].map(c => (poisonHistory[c] + decode(reference[i + c])) * .5).concat(1);
    });
    check(temporalCase, 'motion/receivers equal alpha1 reference exactly', receivers.length > 0 && rgbDifferences(temporal, reference, movingAndReceiving) === 0 && alphaDifferences(temporal, movingAndReceiving, 0) === 0, { pixels: movingAndReceiving.length, rgbMismatches: rgbDifferences(temporal, reference, movingAndReceiving), alphaMismatches: alphaDifferences(temporal, movingAndReceiving, 0) });
    check(temporalCase, 'unaffected pixels preserve exact temporal mix', unaffected.length > 0 && rgbDifferences(temporal, expectedMix, unaffected) === 0 && rgbDifferences(oldTemporal, temporal, unaffected) === 0 && alphaDifferences(temporal, unaffected, 1) === 0, { pixels: unaffected.length, rgbMismatches: rgbDifferences(temporal, expectedMix, unaffected), baselineMismatches: rgbDifferences(oldTemporal, temporal, unaffected), alphaMismatches: alphaDifferences(temporal, unaffected, 1) });
    finish(temporalCase);
    await inputs(constant, image(() => [0, 4, 0, 0]));
    const omitted = await execute(1, .5, 0, true), negative = record('omitted-dispatch negative control');
    const poison = image(() => [9, 7, 5, 0]);
    const poisonMismatches = omitted.reduce((sum, value, i) => sum + Number(value !== poison[i]), 0);
    const oracleFailures = rgbDifferences(omitted, mixedConstant) + alphaDifferences(omitted, all, 1);
    check(negative, 'independent readback sees output poison, oracle rejects omission', poisonMismatches === 0 && oracleFailures === N * 4, { poisonMismatches, oracleFailures, expectedOracleFailures: N * 4 });
    finish(negative);
    const boundary = record('bounded eligibility boundaries (constant fixtures, not resolved metadata acceptance)');
    function exactBoundary(name, actual, expected, expectedAlpha, numbers = {}) {
      const rgbMismatches = rgbDifferences(actual, expected);
      const alphaMismatches = alphaDifferences(actual, all, expectedAlpha);
      check(boundary, name, rgbMismatches === 0 && alphaMismatches === 0,
        { pixels: N, rgbMismatches, alphaMismatches, expectedAlpha, ...numbers });
    }
    const staticFocus = image(() => [0, 4, 0, 0]);
    const movingFocus = image(() => [0, 4, 4, 0]);
    const fractional = image(() => [.25, .5, .75, .5]);
    await inputs(fractional, staticFocus);
    exactBoundary('fractional static source rejects history and preserves .5 mask', await execute(1, .5, 0), fractional, .5);
    exactBoundary('baseline fractional static behavior unchanged', await execute(0, .5, 0), fractional, .5);

    await inputs(constant, movingFocus);
    exactBoundary('reset blocks blending but moving eligibility remains zero', await execute(1, .5, 1, false, { resetAccum: 1 }), constant, 0);
    exactBoundary('baseline reset RGB remains current', await execute(0, .5, 1, false, { resetAccum: 1 }), constant, 1);

    // .01 is not exactly half-representable: bracket it with adjacent f16 values.
    const epsilonBits = half(.01), epsilonHigh = decode(epsilonBits), epsilonLow = decode(epsilonBits - 1);
    const thresholdSquared = Math.fround(.0001);
    const lowSquared = Math.fround(epsilonLow * epsilonLow), highSquared = Math.fround(epsilonHigh * epsilonHigh);
    check(boundary, 'adjacent half values strictly bracket shader squared epsilon', lowSquared <= thresholdSquared && highSquared > thresholdSquared,
      { halfPoint01Bits: epsilonBits, epsilonLow, epsilonHigh, lowSquared, highSquared, thresholdSquared });
    await inputs(constant, image(() => [0, 4, epsilonLow, 0]));
    exactBoundary('adjacent half below .01 remains eligible', await execute(1, .5, 0), mixedConstant, 1, { representedVelocity: epsilonLow });
    exactBoundary('baseline below-epsilon behavior unchanged', await execute(0, .5, 0), mixedConstant, 1);
    await inputs(constant, image(() => [0, 4, epsilonHigh, 0]));
    exactBoundary('half(.01) lies above threshold and rejects history', await execute(1, .5, 0), constant, 0, { representedVelocity: epsilonHigh });

    const diagonal = decode(half(.008));
    await inputs(constant, image(() => [0, 4, diagonal, diagonal]));
    exactBoundary('diagonal .008,.008 rejects by total magnitude', await execute(1, .5, 0), constant, 0,
      { representedComponent: diagonal, representedLength: Math.hypot(diagonal, diagonal) });

    await inputs(constant, staticFocus);
    exactBoundary('phase1 static skips temporal blending and retains eligibility', await execute(1, .5, 0, false, { coveragePhase: 1 }), constant, 1);
    exactBoundary('baseline phase1 static behavior unchanged', await execute(0, .5, 0, false, { coveragePhase: 1 }), constant, 1);
    await inputs(constant, movingFocus);
    exactBoundary('phase1 moving skips temporal blending and retains rejection', await execute(1, .5, 0, false, { coveragePhase: 1 }), constant, 0);
    exactBoundary('phase2 moving rejects history with optics bypassed', await execute(1, .5, 1, false, { coveragePhase: 2 }), constant, 0);

    const sharpen = { mode: 1, sharpness: .25 };
    exactBoundary('mode1 moving frame retains current RGB and zero eligibility', await execute(1, .5, 0, false, sharpen), constant, 0);
    await scoped('copy actual mode1 moving output to candidate history', () => {
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToTexture({ texture: outputs[1] }, { texture: histories[1] }, [W, H]);
      device.queue.submit([encoder.finish()]); result.counts.submissions++;
    });
    await inputs(clean, staticFocus, 0, false);
    exactBoundary('mode1 next static frame rejects actual prior moving history', await execute(1, .5, 0, false, sharpen), clean, 1);
    finish(boundary);
    result.sourceLimitations = [
      'MB-disabled DOF/denoise can gather moving-neighbor radiance at a stationary eligible center; no known-failing case is included in aggregate acceptance.',
      'Phase1/phase2 constant fixtures check local post eligibility only, not full spatial resolve metadata or path rendering acceptance.',
    ];
  } catch (error) {
    result.errors.push(error.stack || String(error));
  } finally {
    if (device) {
      try { await device.queue.onSubmittedWorkDone(); } catch (error) { result.errors.push(`queue fence: ${error.message}`); }
      for (const resource of resources) {
        try { if (resource.mapState === 'mapped') resource.unmap(); resource.destroy(); }
        catch (error) { result.errors.push(`cleanup: ${error.message}`); }
      }
      destroying = true;
      device.destroy();
    }
    result.status = result.errors.length || result.counts.failures || result.cases.length !== 8 ? 'FAIL' : 'PASS';
    result.limits = { maxPostDispatches: MAX_POST_DISPATCHES, actualPostDispatches: result.counts.dispatches, maxOwnedResources: 10, noTimersWorkersOrAutomaticRun: true };
    show();
    // One bounded run per page; reloading is an explicit user action.
  }
});
