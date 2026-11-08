import { createOpticalCentralGuide } from './optical-central-guide.mjs';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Exact static optical source boundary drift');
  return source.replace(before, after);
}

/** Scoped central-guide correspondence only. GPU position-word equality proves
 * this selected triangle unchanged, not material/light/visibility stability.
 * Previous geometry must still use the current render origin and valid epoch. */
export function createExactStaticOpticalGuide({ h, params } = {}) {
  let code = createOpticalCentralGuide({ h, params });
  if (/opticalExactStatic/.test(code)) throw Error('Exact static optical namespace collision');
  const range = h.builder.functionRange;
  const edit = (name, transform) => {
    const original = range(code, name).text;
    code = once(code, original, transform(original));
  };
  code = once(code, 'var<private> opticalPreviousCharacter:vec4f;',
    'var<private> opticalPreviousCharacter:vec4f;\nvar<private> opticalExactStatic:bool;');
  edit('traceCharacter', fn => once(fn, '  opticalPreviousCharacter = vec4f(0.0);',
    '  opticalPreviousCharacter = vec4f(0.0);\n  opticalExactStatic = false;'));
  edit('opticalPreviousPoint', fn => once(fn,
    '  let previous=p[0]*(1.0-bary.x-bary.y)+p[1]*bary.x+p[2]*bary.y;', `
  // Previous header, indices and all three finite vertices were checked above.
  // Independently guard the full current triangle before qaCharacterTriPos.
  let opticalExactBaseValue=u.labMaterialParams.w;
  let opticalExactSize=arrayLength(&characterTris);
  if(opticalExactBaseValue>=0.0&&opticalExactBaseValue<=2147483520.0&&floor(opticalExactBaseValue)==opticalExactBaseValue&&opticalExactSize<=2147483647u) {
    let opticalExactBase=u32(opticalExactBaseValue);
    if(opticalExactBase<=opticalExactSize) {
      let opticalExactRemaining=opticalExactSize-opticalExactBase;
      if(opticalExactRemaining>=16u) {
        if(triangle<=(opticalExactRemaining-16u)/16u) {
          opticalExactStatic=true;
          for(var i=0u;i<3u;i++) {
            opticalExactStatic=opticalExactStatic&&all(bitcast<vec3u>(p[i])==bitcast<vec3u>(qaCharacterTriPos(i32(triangle),i32(i),i32(opticalExactBase))));
          }
        }
      }
    }
  }
  let previous=p[0]*(1.0-bary.x-bary.y)+p[1]*bary.x+p[2]*bary.y;`));
  for (const name of ['opticalMotionForHit', 'opticalGuideForHit']) edit(name, fn => once(fn,
    'previous=opticalPreviousCharacter.xyz;',
    'previous=opticalPreviousCharacter.xyz;\n    if(opticalExactStatic){previous=current;}'));
  return code;
}
