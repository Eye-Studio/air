import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const hash=text=>createHash('sha256').update(text).digest('hex');
const before='9ec03b6e5620adeb52365fa0dc305d1c6a624c44ba1f5cf80b620b8f90cabaa6';
const after='ee0e67db7c23682b277a00d887ee7f4c49cca7b16546fd6f2678a951a5c641e8';
const previous=`    // Linear HDR path: do not clamp to display white before blit transfer.
    color = max(color + (color - blur) * post.sharpness * 1.35, vec3f(0.0));`;
const current=`    // Limit sharpening to the local HDR range, not display white. Unbounded
    // negative lobes turn bright-source edges into black rings before AA.
    let localMin = min(color, min(min(left, right), min(up, down)));
    let localMax = max(color, max(max(left, right), max(up, down)));
    color = clamp(color + (color - blur) * post.sharpness * 1.35,
      max(localMin, vec3f(0.0)), max(localMax, vec3f(0.0)));`;

/** Restore one reviewed rgba16float post revision for historical controls only. */
export function restorePreSharpenPost(input){
  const source=input.toString().replaceAll('\r\n','\n');if(hash(source)===before)return source;
  assert.equal(hash(source),after,'Unreviewed sharpening source revision');
  assert.equal(source.split(current).length,2);const restored=source.replace(current,previous);
  assert.equal(hash(restored),before);return restored;
}
