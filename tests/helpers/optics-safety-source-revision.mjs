import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const hash=s=>createHash('sha256').update(s).digest('hex');
const pairs=[
  ['fde542edc5b6a7ec9e228ede36d74d0f4b8e2b11786b1eb38750f9484c62fe1d','f5dfaf5e08c46f06306b51e9c13cff6b44fde327e6064b9542e4819ea6654fd2'],
  ['5b6a861a234ee84e88040c973515cb2dddd7df7771174e545b6ef4fa0cd946e6','8f385bd636d3b840b928457e92448d342077f19157b326e0f9d255f8f3655cda'],
  ['95107ec8dd8e3d8292c4647827b300bbaf896b6166f87e952562821cd6696117','cffdaabdec80eb9ddeb2b6a1398e2640a879f29904fea65d76d476627c2106fc'],
];
const kernel=`    // Limit sharpening to the local HDR range, not display white. Unbounded
    // negative lobes turn bright-source edges into black rings before AA.
    let localMin = min(color, min(min(left, right), min(up, down)));
    let localMax = max(color, max(max(left, right), max(up, down)));
    color = clamp(color + (color - blur) * post.sharpness * 1.35,
      max(localMin, vec3f(0.0)), max(localMax, vec3f(0.0)));`;
const previous=`    // Linear HDR path: do not clamp to display white before blit transfer.
    color = max(color + (color - blur) * post.sharpness * 1.35, vec3f(0.0));`;
const presentation=`fn presentationRadiance(color: vec3f) -> vec3f {
  // Source targets are rgba16float. Overflow means saturated light, not black.
  // Bound BEFORE filtering: zero/negative kernel weights times infinity are NaN.
  var finite = clamp(color, vec3f(0.0), vec3f(65504.0));
  if (!(color.x == color.x)) { finite.x = 0.0; }
  if (!(color.y == color.y)) { finite.y = 0.0; }
  if (!(color.z == color.z)) { finite.z = 0.0; }
  return finite;
}

`;

/** Reviewed inverses for historical source oracles only. Callers retain their
 * original whole-file pins; this is not execution of new GPU/native frames. */
export function restoreHistoricalOpticsSafety(input){
  let source=input.toString().replaceAll('\r\n','\n');const digest=hash(source);
  const file=pairs.find(([,after])=>after===digest);
  if(pairs.some(([before])=>before===digest))return source;
  if(/function create(?:RayFinishDof|Post|Blit)WGSL/.test(source)&&
    /weight <= 0\.0|Limit sharpening|fn presentationRadiance/.test(source))
    assert.ok(file,'Unreviewed optics safety factory revision');
  if(source.includes('if (weight <= 0.0) { return vec4f(0.0); }')){
    const start=source.indexOf('fn proGatherSample(');assert.ok(start>=0);
    let end=source.indexOf('{',start)+1,depth=1;
    for(;depth&&end<source.length;end++){if(source[end]==='{')depth++;else if(source[end]==='}')depth--;}
    assert.equal(depth,0);const block=source.slice(start,end);
    assert.equal(hash(block),'91f1f30db20bfbb82fe01b9267f57cf5c18050cede3dca5b0d3e771c8675d972');
    const old=block.replace('  if (weight <= 0.0) { return vec4f(0.0); }\n','')
      .replace('  let sampleFx = proOutputRadiance(sp);\n','')
      .replace('  let sampleDepth =','  let sampleFx = proOutputRadiance(sp);\n  let sampleDepth =');
    assert.equal(hash(old),'76c15c35966f25abe15d3b9d4f541a597d96a9ab38c7d863370ded431ef7af1f');
    source=source.slice(0,start)+old+source.slice(end);
  }
  if(source.includes('// Limit sharpening to the local HDR range')){
    assert.equal(source.split(kernel).length,2);source=source.replace(kernel,previous);
  }
  if(source.includes('fn presentationSample(')&&source.includes('fn presentationRadiance(')){
    assert.equal(source.split(presentation).length,2);source=source.replace(presentation,'');
    const sample='presentationRadiance(textureSampleLevel(blitTex, blitSampler, presentationUv(uv, eye), 0.0).rgb)';
    assert.equal(source.split(sample).length,2);source=source.replace(sample,'textureSampleLevel(blitTex, blitSampler, presentationUv(uv, eye), 0.0).rgb');
    source=source.replace('presentationRadiance(textureLoad(blitTex, clamp(base + vec2i(x-1, y-1), lo, hi), 0).rgb)',
      'textureLoad(blitTex, clamp(base + vec2i(x-1, y-1), lo, hi), 0).rgb');
  }
  if(file)assert.equal(hash(source),file[0]);return source;
}
