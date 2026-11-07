import { coreGridPoison } from './relief-core-grid-cases.mjs';
import { analyzeReliefStepOverlap } from './relief-step-overlap.mjs';
const check = (ok, text) => { if (!ok) throw Error('Domain cache readback: ' + text); };
const bytes = (b, n) => Buffer.isBuffer(b) && !(b.buffer instanceof SharedArrayBuffer) && b.length === n;
export function readReliefDomainCacheTiming(raw, hasProducer, hasFallback = false) {
  check(typeof hasFallback === 'boolean' && bytes(raw, hasFallback ? 48 : 32) && typeof hasProducer === 'boolean', 'Exact timestamp packet and phase mode required');
  const ns = Array.from({ length: hasFallback ? 6 : 4 }, (_, i) => raw.readBigUInt64LE(i * 8));
  check(ns[3] >= ns[2] && (!hasProducer || ns[1] >= ns[0] && ns[2] >= ns[1]), 'GPU timestamp order differs');
  check(ns[3] > ns[2] && (!hasProducer || ns[1] > ns[0]), 'Unmeasurable GPU timestamp duration');
  if (hasFallback) check(ns[5] > ns[4] && ns[4] >= ns[3], 'Fallback timestamp order/duration differs');
  const combined = ns[hasFallback ? 5 : 3]-ns[hasProducer ? 0 : 2];
  check(combined <= 120000000000n, 'Timestamp interval exceeds guarded diagnostic wall cap');
  return { producerMs: hasProducer ? Number(ns[1]-ns[0])/1e6 : 0,
    consumerMs: Number(ns[3]-ns[2])/1e6, ...(hasFallback ? { fallbackMs: Number(ns[5]-ns[4])/1e6 } : {}), combinedMs: Number(combined)/1e6 };
}
export function analyzeReliefDomainCache({ headers, records, queries, admission, model, stats, steps }) {
  check(bytes(admission, 16), 'Exact admission required');
  const [frame, source, count, slots] = Array.from({ length: 4 }, (_, i) => admission.readUInt32LE(i * 4));
  check(frame > 0 && source > 0 && count === 12 && slots > 0 && slots <= 128
    && bytes(queries,count*32) && bytes(headers,(count+4)*64) && bytes(records,(count*slots+4)*32), 'Exact bounded identity/extents required');
  check(headers.subarray(count*64).equals(coreGridPoison(256)) && records.subarray(count*slots*32).equals(coreGridPoison(128)), 'Cache tails changed');
  check(Array.isArray(model?.segments?.rays) && model.segments.rays.length === count && Array.from(model.segments.rays).every(Boolean), 'Fixed canonical model required');
  const summary = { readyHeaders: 0, supportedRecords: 0, positiveRecords: 0, fieldEscapes: 0, positiveRootIntervals: 0 };
  const rays = model.segments.rays.map((ray, i) => {
    const at = i*64, tags = Array.from({ length: 4 }, (_, k) => headers.readUInt32LE(at+48+k*4));
    const h = Array.from({ length: 12 }, (_, k) => headers.readFloatLE(at+k*4));
    check(tags[3] === 0 || tags[3] === 1, 'Explicit header readiness required');
    if (tags[3]) {
      check(tags[0] === frame && tags[1] === source && tags[2] === i && h.every(Number.isFinite) && h[3] === 0 && h[7] === 0
        && headers.subarray(at,at+12).equals(queries.subarray(i*32,i*32+12))
        && headers.subarray(at+16,at+28).equals(queries.subarray(i*32+16,i*32+28)), 'Header generation/query identity differs');
      check(h[8] >= 0 && h[9] > 0 && h[10] > h[8] && h[10] <= 1e9 && Number.isInteger(h[11]) && h[11] > 0 && h[11] <= slots, 'Ordered bounded lattice required');
      summary.readyHeaders++;
    } else check(headers.subarray(at,at+64).every(v => v === 0), 'Unready header sentinel differs');
    const bounds = ray.bounds.map(b => ({ interval: b.interval, field: null, positiveInModel: false }));
    for (let j=0;j<slots;j++) {
      const offset=(i*slots+j)*32, v=Array.from({ length:4 },(_,k)=>records.readFloatLE(offset+k*4));
      const r=Array.from({length:4},(_,k)=>records.readUInt32LE(offset+16+k*4));
      check(r[0]===frame && r[1]===source && r[2]===i && (r[3]===0||r[3]===1), 'Record identity/status differs');
      if (!r[3]) { check(v.every(x=>x===0), 'Unresolved record sentinel differs'); continue; }
      check(tags[3]===1 && j<h[11] && v.every(Number.isFinite) && v[0]>=h[8] && v[1]<=h[10]
        && v[0]<v[1] && v[2]<=v[3], 'Supported record outside header');
      const lower=[Math.fround(h[8]+Math.fround(h[9]*j)),Math.fround(h[8]+h[9]*j)];
      const upper=[Math.min(h[10],Math.fround(h[8]+Math.fround(h[9]*(j+1)))),Math.min(h[10],Math.fround(h[8]+h[9]*(j+1)))];
      check(lower.includes(v[0]) && upper.includes(v[1]), 'Record lattice arithmetic differs');
      const positive=v[2]>Math.max(.05,Math.abs(v[1])*1e-6);
      summary.supportedRecords++; summary.positiveRecords+=Number(positive);
      summary.positiveRootIntervals+=Number(positive && ray.expectedRoot>0 && ray.expectedRoot>=v[0] && ray.expectedRoot<=v[1]);
      bounds.push({ interval:v.slice(0,2),field:v.slice(2),positiveInModel:positive });
    }
    return { queryIndex:ray.queryIndex,expectedRoot:ray.expectedRoot,bounds };
  });
  const overlap=analyzeReliefStepOverlap({ canRejectRay:false,segments:{rays} },stats,steps);
  overlap.rows.forEach((ray,i)=>ray.eventRows.forEach(event=> {
    const value=steps.readFloatLE((i*2048+event.event)*16+4);
    summary.fieldEscapes+=Number(rays[i].bounds.some(b=>b.field && event.t>=b.interval[0] && event.t<=b.interval[1] && (value<b.field[0]||value>b.field[1])));
  }));
  return { ...summary, overlap:overlap.all,
    safetyPassed:summary.fieldEscapes===0 && summary.positiveRootIntervals===0 && overlap.all.unsafePositiveEvents===0 && overlap.all.outsideEvents===0,
    nonVacuous:summary.supportedRecords>0 && summary.positiveRecords>0 && overlap.all.positiveEvents>0,
    performanceAccepted:false,fieldCertificate:false };
}
