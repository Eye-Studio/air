/** Reuse the authoritative compensated kernel, without its sampler bindings. */
import { assembleLiquidSparseSupport } from './liquid-sparse-source.mjs';

const SUPPORT_FNS = Object.freeze([
  'sp_finite', 'sp_coord', 'sp_lower_index', 'sp_tile', 'sp_planar_range',
]);
const SUPPORT_NAMES = Object.freeze({
  sp_planar_range: 'sfSupportPlanarRange',
  sp_lower_index: 'sfSupportLowerIndex',
  sp_finite: 'sfSupportFinite',
  sp_coord: 'sfSupportCoord',
  sp_tile: 'sfSupportTile',
});

function extractUniqueFunction(source, name) {
  const needle = `fn ${name}(`;
  const starts = [];
  let from = 0;
  while (true) {
    const at = source.indexOf(needle, from);
    if (at < 0) break;
    const before = at === 0 ? '\n' : source[at - 1];
    if (before === '\n' || before === ' ' || at === 0) starts.push(at);
    from = at + needle.length;
  }
  if (starts.length !== 1) throw Error(`expected one authoritative ${name}`);
  const start = starts[0];
  const brace = source.indexOf('{', start);
  if (brace < 0) throw Error(`expected one authoritative ${name}`);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        const text = source.slice(start, i + 1);
        if (/@group\b|@binding\b|var<storage|var<uniform/.test(text)) {
          throw Error(`${name} contains unexpected declarations or bindings`);
        }
        return text;
      }
    }
  }
  throw Error(`expected one authoritative ${name}`);
}

function namespaceSupportHelpers(text) {
  const next = text
    .replace(/\bsp\.metrics\.x\b/g, 'sf.metric.x')
    .replace(/\bsp\.metrics\.y\b/g, 'sf.metric.y')
    .replace(/\bsp\.metrics\.z\b/g, 'sf.metric.w')
    .replace(/\bSP_SENTINEL\b/g, 'SF_SENTINEL')
    .replace(/\bSP_MAX_F32\b/g, 'SF_MAX')
    .replace(/\b(?:sp_planar_range|sp_lower_index|sp_finite|sp_coord|sp_tile)\b/g, name => SUPPORT_NAMES[name]);
  if (/\bsp\.|SP_SENTINEL|SP_MAX_F32|\bfn sp_/.test(next)) {
    throw Error('support helper namespace residue');
  }
  return next;
}

export function liquidFilmNumericalCore(source) {
  if(typeof source!=='string')throw TypeError('liquid film WGSL source required');
  const pi=[...source.matchAll(/^const PI: f32 = ([^;\n]+);$/gm)];
  const begin=[...source.matchAll(/\bfn wideAdd\(/g)],end=[...source.matchAll(/\bfn workOk\(/g)];
  if(pi.length!==1||begin.length!==1||end.length!==1||end[0].index<=begin[0].index) {
    throw Error('unique film numerical boundary required');
  }
  const core=source.slice(begin[0].index,end[0].index);
  const functions=[...core.matchAll(/\bfn (\w+)\(/g)].map(m=>m[1]).sort();
  if(JSON.stringify(functions)!==JSON.stringify(['wideAdd','wideDiv','wideFilm','wideMul'])
    ||[...core.matchAll(/\bstruct WideFilm\b/g)].length!==1
    ||/@group\b|@binding\b|\b(?:params|queries|deposits|candidate|status|published|frozen)\b/.test(core)) {
    throw Error('film numerical core contains unexpected declarations or bindings');
  }
  const names={PI:'FILM_PI',wideAdd:'filmWideAdd',wideDiv:'filmWideDiv',wideFilm:'filmWideKernel',wideMul:'filmWideMul',WideFilm:'FilmWideSample'};
  const rename=text=>text.replace(/\b(?:PI|wideAdd|wideDiv|wideFilm|wideMul|WideFilm)\b/g,name=>names[name]);
  return `${rename(pi[0][0])}\n\n${rename(core).trim()}\n`;
}

export function assembleSparseLiquidFilm(fieldSource,filmSource,supportSource,surfaceSource) {
  if(typeof fieldSource!=='string'||!fieldSource.trim())throw TypeError('sparse film field source required');
  if(typeof supportSource!=='string'||!supportSource.trim())throw TypeError('sparse film support source required');
  if(typeof surfaceSource!=='string'||!surfaceSource.trim())throw TypeError('sparse film surface source required');
  if(/\b(?:fn|struct|const)\s+(?:filmWide\w+|FilmWideSample|FILM_PI)\b/.test(fieldSource)) {
    throw Error('sparse film must not redefine authoritative numerical core');
  }
  if(/\bfn\s+(?:sfSupport\w+|sp_finite|sp_coord|sp_lower_index|sp_tile|sp_planar_range)\b/.test(fieldSource)) {
    throw Error('sparse film must not redefine transplanted support helpers');
  }
  const helpers=SUPPORT_FNS.map(name=>extractUniqueFunction(supportSource,name));
  const namespaced=namespaceSupportHelpers(helpers.join('\n\n'));
  return `${liquidFilmNumericalCore(filmSource)}\n${assembleLiquidSparseSupport(fieldSource,surfaceSource)}\n${namespaced}\n`;
}
