// QA-only shared parent branch on the exact published clear/dry point source.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const capturePin = '3f8f7dcbf1c303aa2b64180b73f254762620a76d5a0e668b8f826e621e7b7c5e';
const functionPin = '48e49a30602a9c909252aff27e0bec2dd7116c2d55eb6ea06c508ae401d3a658';
function blockAt(source, marker) {
  if (source.split(marker).length !== 2) throw Error('Parent fusion branch anchor');
  const start = source.indexOf(marker), open = source.indexOf('{', start);
  let end = open + 1, depth = 1;
  while (end < source.length && depth) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  if (depth) throw Error('Unclosed parent branch');
  return { start, end, body: source.slice(open + 1, end - 1), text: source.slice(start, end) };
}
export function fusePointParentSource(source, range) {
  if (typeof source !== 'string' || typeof range !== 'function') throw Error('Source/range required');
  if (!source.includes('fn globalReliefTraceSample(')) return source;
  const fn = range(source, 'globalReliefTraceSample');
  if (!fn || source.slice(fn.start, fn.end) !== fn.text || sha(fn.text) !== functionPin) throw Error('Published point trace function required');
  const broad = blockAt(fn.text, '    if (broad > 1.0) {');
  const parent = blockAt(fn.text, '    if (distance > 1.0) {');
  const declarations = `
    let frame = globalReliefPointFrameAt(d);
    let coordinate = pointHeightCoordinate(frame, pos);
    var distance = pointFusionDistance(frame, coordinate);
    var localDescriptor = d;
` + '    \n';
  if (fn.text.slice(broad.end, parent.start) !== declarations
      || broad.body.replace('\n      let distance = broad;\n', '').trim() !== parent.body.trim()) throw Error('Identical parent branches required');
  const joined = `    var frame: PointHeightFrame;
    var coordinate: vec2f;
    var distance = broad;
    if (!(broad > 1.0)) {
      frame = globalReliefPointFrameAt(d);
      coordinate = pointHeightCoordinate(frame, pos);
      distance = pointFusionDistance(frame, coordinate);
    }
    var localDescriptor = d;
` + '    \n';
  const text = fn.text.slice(0, broad.start) + joined + fn.text.slice(parent.start);
  return source.slice(0, fn.start) + text + source.slice(fn.end);
}
export function fusePointParentCapture(bytes, range) {
  if (!Buffer.isBuffer(bytes) || sha(bytes) !== capturePin) throw Error('Published sky-fusion capture required');
  return transformDryStageCapture(bytes, (source, id) => id === 'specularSolarLighting' ? fusePointParentSource(source, range) : source);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: PUBLISHED.airspc NEW.airspc');
  const { builder } = await loadRayTransport('specular');
  const output = fusePointParentCapture(readFileSync(process.argv[2]), builder.functionRange);
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(sha(output));
}
