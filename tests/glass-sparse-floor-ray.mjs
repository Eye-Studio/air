/**
 * Bounded vertical sparse-field ray probes at floor-adjacent evidence sites.
 * GPU path mirrors tests/liquid-sparse-ray-browser.mjs; Node uses CPU reference.
 */
import { intersectSparseLiquidRay } from '../engine/water/sparse-liquid-ray-reference.mjs';
import { decodeSparsePublication, sparseLatticeCoord } from '../engine/water/sparse-publication.mjs';
import { FLOOR_WITNESS_DEFAULT_CONTROLS } from './glass-sparse-floor-witness.mjs';

const f32 = Math.fround;

export const FLOOR_VERTICAL_RAY_SCOPE =
  'Bounded vertical WGSL sparseLiquidFieldIntersect probes at iso-positive floor samples; not visible puddle or conserved volume';

const PROBE_SHADER_SUFFIX = `
@group(0) @binding(0) var<storage,read> liquidField:array<vec4f>;
@group(0) @binding(1) var<storage,read> rayInputs:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> rayOutputs:array<vec4f>;
@compute @workgroup_size(64)
fn floorVerticalProbe(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&rayInputs)/3u){return;}
  let origin=rayInputs[i*3u];let direction=rayInputs[i*3u+1u];
  let hit=sparseLiquidFieldIntersect(origin.xyz,direction.xyz,origin.w,direction.w,u32(rayInputs[i*3u+2u].x));
  rayOutputs[i*3u]=vec4f(hit.t,hit.normal);
  rayOutputs[i*3u+1u]=vec4f(f32(hit.valid),f32(hit.exhausted),f32(hit.entering),0.0);
  let sample=sparseLiquidSample(origin.xyz);
  rayOutputs[i*3u+2u]=vec4f(sample,0.0,0.0);
}`;

export function createFloorVerticalRayProbeWGSL(webgpuRayFactory) {
  if (!webgpuRayFactory?.createRayLiquidWGSL || !webgpuRayFactory?.createRayLiquidSparseWGSL) {
    throw new TypeError('webgpuRay factory required');
  }
  return webgpuRayFactory.createRayLiquidWGSL()
    + webgpuRayFactory.createRayLiquidSparseWGSL()
    + PROBE_SHADER_SUFFIX;
}

function trilinearSample(pub, point) {
  const { tiles, floats, tileCount, tileCells, pitch, nodeBase, nodesPerTile } = pub;
  const n = tileCells + 1;
  for (let t = 0; t < tileCount; t++) {
    const tb = 32 + t * 4;
    const axes = [0, 1, 2].map(k => Array.from({ length: n }, (_, i) => sparseLatticeCoord(pitch, tiles[tb + k], tileCells, i)));
    if (axes.some((a, k) => point[k] < a[0] || point[k] > a[tileCells])) continue;
    const cell = axes.map((a, k) => {
      for (let i = 0; i < tileCells; i++) if (point[k] <= a[i + 1]) return i;
      return tileCells - 1;
    });
    const u = axes.map((a, k) => (point[k] - a[cell[k]]) / (a[cell[k] + 1] - a[cell[k]]));
    let value = 0;
    for (let i = 0; i < 8; i++) {
      const p = cell.map((v, k) => v + ((i >> k) & 1));
      let weight = 1;
      for (let k = 0; k < 3; k++) weight *= ((i >> k) & 1) ? u[k] : 1 - u[k];
      value += weight * floats[nodeBase + (t * nodesPerTile + (p[2] * n + p[1]) * n + p[0]) * 4];
    }
    return { inDomain: true, value: f32(value) };
  }
  return { inDomain: false, value: f32(-pub.floats[5]) };
}

/**
 * Pick world XZ origins where trilinear phi exceeds iso in the floor band (not corner-only centers).
 */
export function selectFloorVerticalRaySites(publication, status, floorScan, options = {}) {
  const {
    isoLevel = floorScan.threshold?.iso ?? 0,
    maxProbes = 8,
    probeHeightM = null,
    dryControl = FLOOR_WITNESS_DEFAULT_CONTROLS.dry,
  } = options;
  const floorY = f32(floorScan.threshold.floorY);
  const bandM = f32(floorScan.threshold.bandM);
  const iso = f32(isoLevel);
  const pitch = f32(floorScan.footprint.pitch);
  const pub = decodeSparsePublication(
    publication instanceof Uint32Array ? publication : new Uint32Array(publication),
    status instanceof Uint32Array ? status : new Uint32Array(status),
    iso,
  );
  const rise = f32(probeHeightM ?? Math.max(bandM * 4, pitch * 6, 0.03));
  const sites = [];
  const seen = new Set();
  const key = (x, z) => `${f32(x).toString()}:${f32(z).toString()}`;
  const locations = [...(floorScan.outsideVesselFloorAdjacent.locations ?? [])]
    .sort((a, b) => b.peakPhi - a.peakPhi);
  const step = f32(pitch / 8);
  for (const loc of locations) {
    if (sites.length >= maxProbes) break;
    const half = f32(pitch / (2 * floorScan.footprint.tileCells));
    const lo = loc.bounds?.lo ?? loc.center.map((c, k) => f32(c - half));
    const hi = loc.bounds?.hi ?? loc.center.map((c, k) => f32(c + half));
    let best = null;
    const ySample = f32(Math.min(floorY + bandM * 0.5, hi[1]));
    for (let x = lo[0]; x <= hi[0] + step * 0.5; x = f32(x + step)) {
      for (let z = lo[2]; z <= hi[2] + step * 0.5; z = f32(z + step)) {
        const sample = trilinearSample(pub, [f32(x), ySample, f32(z)]);
        if (sample.inDomain && sample.value > iso) {
          const phi = sample.value;
          if (!best || phi > best.phi) best = { x: f32(x), z: f32(z), ySample, phi };
        }
      }
    }
    if (!best) continue;
    const probeKey = key(best.x, best.z);
    if (seen.has(probeKey)) continue;
    seen.add(probeKey);
    const originY = f32(floorY + rise);
    sites.push(Object.freeze({
      kind: 'evidence',
      xz: Object.freeze([best.x, best.z]),
      origin: Object.freeze([best.x, originY, best.z]),
      scalarAtBand: best.phi,
      peakPhi: loc.peakPhi,
    }));
  }
  const dry = dryControl.map(f32);
  return Object.freeze({
    floorY,
    rise,
    iso,
    dry: Object.freeze({
      kind: 'dry-control',
      xz: Object.freeze([dry[0], dry[2]]),
      origin: Object.freeze([dry[0], f32(floorY + rise), dry[2]]),
    }),
    evidence: Object.freeze(sites),
    selected: sites.length,
    positiveCells: floorScan.outsideVesselFloorAdjacent.positiveCells,
  });
}

function packProbeRays(plan, { maxWork = 65536, tMin = 0 } = {}) {
  const rays = [plan.dry, ...plan.evidence];
  const data = new Float32Array(rays.length * 12);
  const tMax = f32(plan.rise * 1.25);
  rays.forEach((ray, i) => {
    const origin = ray.origin;
    data.set([
      ...origin, tMin,
      0, -1, 0, tMax,
      maxWork, 0, 0, 0,
    ], i * 12);
  });
  return { rays, data, tMax };
}

export function referenceFloorVerticalRayProbes(publication, status, plan, options = {}) {
  const { maxWork = 65536, isoLevel = plan.iso } = options;
  const { rays, tMax } = packProbeRays(plan, options);
  const pub = publication instanceof Uint32Array ? publication : new Uint32Array(publication);
  const st = status instanceof Uint32Array ? status : new Uint32Array(status);
  const results = rays.map((ray, i) => {
    const hit = intersectSparseLiquidRay(pub, {
      status: st,
      origin: ray.origin,
      direction: [0, -1, 0],
      tMin: 0,
      tMax,
      isoLevel,
      maxEvaluations: maxWork,
    });
    const hitY = hit.hit && Number.isFinite(hit.t)
      ? f32(ray.origin[1] - hit.t)
      : null;
    return Object.freeze({
      kind: ray.kind,
      xz: ray.xz,
      origin: ray.origin,
      valid: hit.valid,
      exhausted: hit.exhausted,
      hit: hit.hit,
      hitY,
      aboveFloor: hitY !== null && hitY > plan.floorY,
      belowFloor: hitY !== null && hitY <= plan.floorY,
      entering: hit.entering,
      t: hit.hit ? f32(hit.t) : null,
      index: i,
    });
  });
  const dry = results[0];
  const evidence = results.slice(1);
  return Object.freeze({
    mode: 'cpu-reference',
    scope: FLOOR_VERTICAL_RAY_SCOPE,
    committedFrame: 198,
    counts: Object.freeze({
      rays: results.length,
      evidenceRays: evidence.length,
      validHits: evidence.filter(r => r.hit && r.valid).length,
      aboveFloorHits: evidence.filter(r => r.aboveFloor).length,
      belowFloorHits: evidence.filter(r => r.belowFloor).length,
      dryMiss: !dry.hit && dry.valid,
    }),
    dry,
    evidence,
    results,
  });
}

let gpuPipelineCache = null;

async function floorVerticalGpuPipeline(device, webgpuRayFactory) {
  if (gpuPipelineCache?.device === device) return gpuPipelineCache;
  const source = createFloorVerticalRayProbeWGSL(webgpuRayFactory);
  device.pushErrorScope('validation');
  const module = device.createShaderModule({ code: source, label: 'floor vertical sparse probe' });
  const compilation = await module.getCompilationInfo();
  const errors = compilation.messages.filter(m => m.type === 'error');
  if (errors.length) throw new Error(errors.map(m => `${m.lineNum}:${m.linePos} ${m.message}`).join('\n'));
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module, entryPoint: 'floorVerticalProbe' },
  });
  const validation = await device.popErrorScope();
  if (validation) throw new Error(validation.message);
  gpuPipelineCache = { device, pipeline };
  return gpuPipelineCache;
}

export async function probeCommittedSparseFloorVertical(
  device,
  fieldGpu,
  statusGpu,
  floorScan,
  scene,
  webgpuRayFactory,
  options = {},
) {
  const publicationRead = device.createBuffer({
    size: fieldGpu.size,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const statusRead = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(fieldGpu, 0, publicationRead, 0, fieldGpu.size);
    encoder.copyBufferToBuffer(statusGpu, 0, statusRead, 0, 16);
    device.queue.submit([encoder.finish()]);
    await publicationRead.mapAsync(GPUMapMode.READ);
    await statusRead.mapAsync(GPUMapMode.READ);
    const fieldBytes = publicationRead.getMappedRange().slice(0);
    const statusBytes = statusRead.getMappedRange().slice(0, 16);
    publicationRead.unmap();
    statusRead.unmap();
    const publication = new Uint32Array(fieldBytes);
    const status = new Uint32Array(statusBytes);
    const plan = selectFloorVerticalRaySites(publication, status, floorScan, {
      ...options,
      dryControl: options.dryControl ?? FLOOR_WITNESS_DEFAULT_CONTROLS.dry,
    });
  const cpuReference = referenceFloorVerticalRayProbes(publication, status, plan, options);
    if (!plan.evidence.length) {
      return Object.freeze({
        mode: 'skipped-no-sites',
        scope: FLOOR_VERTICAL_RAY_SCOPE,
        committedFrame: 198,
        plan,
        cpuReference,
        counts: Object.freeze({ ...cpuReference.counts, gpuDispatched: 0 }),
      });
    }
    const { data, rays } = packProbeRays(plan, options);
    const { pipeline } = await floorVerticalGpuPipeline(device, webgpuRayFactory);
    const field = fieldGpu;
    const rayBuf = device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(rayBuf, 0, data);
    const outSize = rays.length * 48;
    const result = device.createBuffer({ size: outSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const readback = device.createBuffer({ size: outSize, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [field, rayBuf, result].map((buffer, binding) => ({ binding, resource: { buffer } })),
      });
      const passEnc = device.createCommandEncoder();
      const pass = passEnc.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(rays.length / 64));
      pass.end();
      passEnc.copyBufferToBuffer(result, 0, readback, 0, outSize);
      device.queue.submit([passEnc.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const actual = new Float32Array(readback.getMappedRange().slice(0));
      readback.unmap();
      const gpu = rays.map((ray, i) => {
        const p = i * 12;
        const valid = actual[p + 4] === 1;
        const exhausted = actual[p + 5] === 1;
        const hit = actual[p] >= 0;
        const hitY = hit ? f32(ray.origin[1] - actual[p]) : null;
        return Object.freeze({
          kind: ray.kind,
          xz: ray.xz,
          valid,
          exhausted,
          hit,
          hitY,
          aboveFloor: hitY !== null && hitY > plan.floorY,
          belowFloor: hitY !== null && hitY <= plan.floorY,
          entering: actual[p + 6] === 1,
          t: hit ? f32(actual[p]) : null,
        });
      });
      const dryGpu = gpu[0];
      const evidenceGpu = gpu.slice(1);
      return Object.freeze({
        mode: 'gpu',
        scope: FLOOR_VERTICAL_RAY_SCOPE,
        committedFrame: 198,
        plan,
        cpuReference,
        counts: Object.freeze({
          rays: gpu.length,
          evidenceRays: evidenceGpu.length,
          validHits: evidenceGpu.filter(r => r.hit && r.valid).length,
          aboveFloorHits: evidenceGpu.filter(r => r.aboveFloor).length,
          belowFloorHits: evidenceGpu.filter(r => r.belowFloor).length,
          dryMiss: !dryGpu.hit && dryGpu.valid,
          gpuDispatched: gpu.length,
          cpuAboveFloorHits: cpuReference.counts.aboveFloorHits,
        }),
        dry: dryGpu,
        evidence: evidenceGpu,
        gpu,
      });
    } finally {
      rayBuf.destroy();
      result.destroy();
      readback.destroy();
    }
  } finally {
    publicationRead.destroy();
    statusRead.destroy();
  }
}