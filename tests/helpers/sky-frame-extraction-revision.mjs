import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {restoreSolarPacketSource} from './solar-packet-source-revision.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');

/** Authenticate a pure function move; not new GPU qualification. */
export function restoreInlineSkyFrame(source,extracted){
  source=source.toString().replaceAll('\r\n','\n');
  extracted=restoreSolarPacketSource('engine/render/sky-indirect-frame.mjs',extracted);
  const before='fc0fb0c207e5fabb2b095b96fa9131d480309b5629ac038f8432a357d58a99e5';
  if(sha(source)===before)return source;
  assert.equal(sha(source),'7ee973e007a314e0424eb979be2db01272c096630db986b504ce7bbac00c05fb');
  assert.equal(sha(extracted),'d87ba351cb66b8fb2edeecef741fff5cc8e9454b4c34506545f0ad86f8f74876');
  const moved="import {matchesSkyIndirectFrame} from '../engine/render/sky-indirect-frame.mjs';\nexport {matchesSkyIndirectFrame};\n";
  assert.equal(source.split(moved).length,2);source=source.replace(moved,'');
  const marker='/** Optional indirect variant.';
  assert.equal(source.split(marker).length,2);
  const fn=extracted.slice(extracted.indexOf('export function matchesSkyIndirectFrame'));
  source=source.replace(marker,fn+'\n'+marker);
  assert.equal(sha(source),before);return source;
}
