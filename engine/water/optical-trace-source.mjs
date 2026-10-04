const MAX_PIXELS = 384 * 384;
const HEADER_RECORDS = 4;
const EVENT_STRIDE = 8;
const MAX_EVENTS = 63;
const TRACE_RECORDS = 512;

function fail(reason) {
  throw Error(`optical trace ${reason}`);
}

function uniqueIndex(source, needle, label) {
  const index = source.indexOf(needle);
  if (index < 0) fail(`missing ${label}`);
  if (source.indexOf(needle, index + needle.length) >= 0) fail(`duplicate ${label}`);
  return index;
}

function functionSpan(source, name) {
  const start = uniqueIndex(source, `fn ${name}(`, name);
  const brace = source.indexOf('{', start);
  if (brace < 0) fail(`unclosed ${name}`);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return { start, end: i + 1 };
    }
  }
  fail(`unclosed ${name}`);
}

function replaceSpan(source, span, next) {
  return source.slice(0, span.start) + next + source.slice(span.end);
}

function excerptAt(source, index) {
  const from = source.lastIndexOf('\n', index) + 1;
  const to = source.indexOf('\n', index);
  return source.slice(from, to < 0 ? source.length : to).trim().slice(0, 160);
}

function pixelXY(pixelIndex, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    fail('invalid pixel');
  }
  const total = width * height;
  if (!Number.isSafeInteger(total) || total > MAX_PIXELS) fail('invalid pixel');
  if (!Number.isInteger(pixelIndex) || pixelIndex < 0 || pixelIndex >= total) fail('invalid pixel');
  return { x: pixelIndex % width, y: Math.floor(pixelIndex / width) };
}

function instrumentInvalidSites(fnSource) {
  const invalid = 'return liquidInvalidHit();';
  const rootNeedle = 'if (root < 0.0)';
  uniqueIndex(fnSource, rootNeedle, 'root < 0.0');
  const sites = [];
  let nextId = 0;
  let instrumented = '';
  let cursor = 0;
  while (true) {
    const found = fnSource.indexOf(invalid, cursor);
    if (found < 0) {
      instrumented += fnSource.slice(cursor);
      break;
    }
    const id = nextId++;
    sites.push(Object.freeze({ id, anchor: excerptAt(fnSource, found) }));
    instrumented += fnSource.slice(cursor, found) + `return glvTraceInvalid(${id}u);`;
    cursor = found + invalid.length;
  }
  if (!sites.length) fail('missing liquidInvalidHit');
  const wrappedRoot = /if \(root < 0\.0\) \{\s*return glvTraceInvalid\((\d+)u\);\s*\}/;
  const matches = [...instrumented.matchAll(new RegExp(wrappedRoot.source, 'g'))];
  if (matches.length !== 1) fail(matches.length ? 'duplicate root < 0.0' : 'missing root < 0.0');
  const capture = `if (root < 0.0) {
          if (glvTraceSelected) {
            trace[2] = poly;
            trace[3] = vec4f(span, tLo, tHi, root);
            trace[508] = vec4f(lo, 0.0);
            trace[509] = vec4f(hi, 0.0);
            trace[510] = vec4f(dens[0], dens[1], dens[2], dens[3]);
            trace[511] = vec4f(dens[4], dens[5], dens[6], dens[7]);
          }
          return glvTraceInvalid(${matches[0][1]}u);
        }`;
  instrumented = instrumented.replace(wrappedRoot, capture);
  const spanMatches=[...instrumented.matchAll(/if \(!\(span > 0\.0\)\) \{ return glvTraceInvalid\((\d+)u\); \}/g)];
  if(spanMatches.length!==1)fail('missing or duplicate span guard');
  const spanSite=Number(spanMatches[0][1]);
  instrumented=instrumented.replace(spanMatches[0][0],`if (!(span > 0.0)) {
          if(glvTraceSelected){
            trace[2]=vec4f(tMaxX,tMaxY,tMaxZ,tEnter);
            trace[3]=vec4f(span,tLo,tHi,tExit);
            trace[508]=vec4f(vec3f(vec3i(ix,iy,iz)),f32(tileIndex));
            trace[509]=vec4f(vec3f(xyz),hdr.pitch);
            trace[510]=vec4f(dens[0],dens[1],dens[2],dens[3]);
            trace[511]=vec4f(dens[4],dens[5],dens[6],dens[7]);
          }
          return glvTraceInvalid(${spanSite}u);
        }`);
  if (instrumented.includes(invalid)) fail('unwrapped liquidInvalidHit');
  return { instrumented, sites: Object.freeze(sites), rootSite:Number(matches[0][1]),spanSite };
}

function insertAfter(source, needle, label, text) {
  const index = uniqueIndex(source, needle, label);
  const at = index + needle.length;
  return source.slice(0, at) + text + source.slice(at);
}

/** Pure diagnostic WGSL rewrite. Does not change intersection arithmetic. */
export function createGlassOpticalTraceSource(source, { pixelIndex, width, height } = {}) {
  if (typeof source !== 'string' || !source) fail('missing source');
  const pixel = pixelXY(pixelIndex, width, height);
  if (!/\bmedium:\s*u32\b/.test(source) || !source.includes('path.medium')) fail('missing GlvPath medium');
  uniqueIndex(source, '@group(0) @binding(3)', 'binding 3');
  if (source.includes('@group(0) @binding(4)')) fail('duplicate binding 4');
  uniqueIndex(source, 'fn glvMediaForHit(', 'glvMediaForHit');
  uniqueIndex(source, 'fn glvBoundaryPoint(', 'glvBoundaryPoint');
  uniqueIndex(source, 'fn fsMain(', 'fsMain');
  uniqueIndex(source, 'var diagTrace = GLV_DIAG_NONE;', 'diagTrace');
  uniqueIndex(source, 'let linear = glvTrace(', 'glvTrace call');

  const sparseSpan = functionSpan(source, 'sparseLiquidFieldIntersectAfter');
  const { instrumented: sparseFn, sites, rootSite,spanSite } = instrumentInvalidSites(source.slice(sparseSpan.start, sparseSpan.end));
  let next = replaceSpan(source, sparseSpan, sparseFn);
  const capSpan=functionSpan(next,'massCapRayInterval');
  let capFn=next.slice(capSpan.start,capSpan.end),capSite=0;
  const capSites=[];
  capFn=capFn.replace(/return massCapRayInvalid\(\);/g,(match,index)=>{
    capSites.push(Object.freeze({id:capSite,anchor:excerptAt(next.slice(capSpan.start,capSpan.end),index)}));
    return `return glvTraceCapInvalid(${capSite++}u);`;
  });
  if(!capSite)fail('missing generic cap invalid sites');
  next=replaceSpan(next,capSpan,capFn);
  next=insertAfter(next,'    var interval:MassCapRayInterval;','cap interval declaration',`
    if(glvTraceSelected){glvTraceCapSite=0xffffffffu;}`);
  const capInvalid='if(interval.valid!=1u){*diag=select(7u,8u,originFeature==feature);return;}';
  uniqueIndex(next,capInvalid,'cap invalid branch');
  next=next.replace(capInvalid,`if(interval.valid!=1u){
      if(glvTraceSelected){
        trace[1]=vec4f(f32(glvTraceCapSite),1.0,f32(glvTraceCurrentEvent),3.0);
        trace[2]=c;trace[3]=vec4f(floor,rayMin,min((*best).t,1.0e4),f32(feature));
        trace[508]=vec4f(originNormal,0.0);trace[509]=vec4f(0.0);
        trace[510]=vec4f(0.0);trace[511]=vec4f(0.0);
      }
      *diag=select(7u,8u,originFeature==feature);return;
    }`);

  const traceSpan = functionSpan(next, 'glvTrace');
  let glvTrace = next.slice(traceSpan.start, traceSpan.end);
  uniqueIndex(glvTrace, 'for (var guard = 0u; guard < 64u;', '64-event loop');
  uniqueIndex(glvTrace, 'let hit = glvNearestScene(path.ro', 'nearestScene');
  uniqueIndex(glvTrace, 'let media = glvMediaForHit(path, hit, pose, dims);', 'media hook');
  glvTrace = insertAfter(glvTrace, '    events = events + 1u;', 'event increment', `
    var glvTraceN: u32 = ${MAX_EVENTS}u;
    if(glvTraceSelected){glvTraceCurrentEvent=events-1u;}
    if (glvTraceSelected && glvTraceEventSlot < ${MAX_EVENTS}u) {
      glvTraceN = glvTraceEventSlot;
      glvTraceEventSlot = glvTraceN + 1u;
      let glvTraceBase = ${HEADER_RECORDS}u + ${EVENT_STRIDE}u * glvTraceN;
      trace[glvTraceBase] = vec4f(path.ro, f32(path.depth));
      trace[glvTraceBase + 1u] = vec4f(path.rd, f32(path.medium));
      trace[glvTraceBase + 2u] = vec4f(path.weight, f32(path.originFeature));
    } else if (glvTraceSelected) {
      glvTraceTruncated = true;
    }`);
  const nearestEnd = glvTrace.indexOf(';', uniqueIndex(glvTrace, '    let hit = glvNearestScene(path.ro', 'nearestScene'));
  if (nearestEnd < 0) fail('missing nearestScene terminator');
  glvTrace = glvTrace.slice(0, nearestEnd + 1) + `
    if (glvTraceSelected && glvTraceN < ${MAX_EVENTS}u) {
      let glvTraceBase = ${HEADER_RECORDS}u + ${EVENT_STRIDE}u * glvTraceN;
      trace[glvTraceBase + 3u] = vec4f(hit.normal, hit.t);
      trace[glvTraceBase + 4u] = vec4f(f32(hit.kind), f32(hit.feature), f32(hit.waterBefore), f32(hit.waterAfter));
      trace[glvTraceBase + 5u] = vec4f(0.0, 0.0, f32(localDiag), 0.0);
    }` + glvTrace.slice(nearestEnd + 1);
  glvTrace = insertAfter(glvTrace, '    let media = glvMediaForHit(path, hit, pose, dims);', 'media hook', `
    if (glvTraceSelected && glvTraceN < ${MAX_EVENTS}u) {
      let glvTraceBase = ${HEADER_RECORDS}u + ${EVENT_STRIDE}u * glvTraceN;
      let glvTraceBoundary = glvBoundaryPoint(path, hit, pose, dims);
      trace[glvTraceBase + 5u] = vec4f(f32(media.before), f32(media.after), f32(localDiag), 0.0);
      trace[glvTraceBase + 6u] = vec4f(glvTraceBoundary, 0.0);
      trace[glvTraceBase + 7u] = vec4f(0.0);
    }`);
  next = replaceSpan(next, traceSpan, glvTrace);

  next = insertAfter(next, '  var diagTrace = GLV_DIAG_NONE;', 'diagTrace', `
  glvTraceSelected = all(floor(in.pos.xy) == vec2f(${pixel.x}.0, ${pixel.y}.0));
  glvTraceEventSlot = 0u;
  glvTraceTruncated = false;`);
  next = insertAfter(next, '  let linear = glvTrace(eye, rd, pose, dims, &diagTrace);', 'glvTrace call', `
  if (glvTraceSelected) {
    trace[0] = vec4f(f32(min(glvTraceEventSlot, ${MAX_EVENTS}u)), f32(diagTrace), select(0.0,1.0,glvTraceTruncated), 0.0);
  }`);

  const helpers = `@group(0) @binding(4) var<storage, read_write> trace: array<vec4f>;
var<private> glvTraceSelected: bool = false;
var<private> glvTraceEventSlot: u32 = 0u;
var<private> glvTraceTruncated: bool = false;
var<private> glvTraceCurrentEvent: u32 = 0u;
var<private> glvTraceCapSite:u32=0xffffffffu;
fn glvTraceCapInvalid(site:u32)->MassCapRayInterval{
  if(glvTraceSelected){glvTraceCapSite=site;}
  return massCapRayInvalid();
}
fn glvTraceInvalid(site: u32) -> LiquidFieldHit {
  if (glvTraceSelected) {
    trace[1] = vec4f(f32(site), 1.0, f32(glvTraceCurrentEvent), select(select(0.0,1.0,site==${rootSite}u),2.0,site==${spanSite}u));
    if(site!=${rootSite}u && site!=${spanSite}u){
      trace[2]=vec4f(0.0);trace[3]=vec4f(0.0);
      trace[508]=vec4f(0.0);trace[509]=vec4f(0.0);
      trace[510]=vec4f(0.0);trace[511]=vec4f(0.0);
    }
  }
  return liquidInvalidHit();
}
`;
  const bind3 = uniqueIndex(next, '@group(0) @binding(3)', 'binding 3');
  const bind3Line = next.indexOf('\n', bind3);
  next = next.slice(0, bind3Line + 1) + helpers + next.slice(bind3Line + 1);
  uniqueIndex(next, '@group(0) @binding(4)', 'binding 4');
  if (!next.includes(`array<vec4f>`) || next.includes(`trace[${TRACE_RECORDS}]`)) fail('layout bounds');
  return Object.freeze({ source: next, sites,capSites:Object.freeze(capSites) });
}
