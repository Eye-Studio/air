// Explicit research capture transform. Not imported by the game or shader build.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function indexedSpecularBase(code) {
  const old = `  let base = specularStageRecords[recordIndex].base;
  let h2 = traceScene(base.reflOrigin, base.reflDir);
    var leaf: SpecularContinuationLeaf;
    leaf.ro = base.reflOrigin;
    leaf.rd = base.reflDir;
    leaf.hit = h2;
    leaf.useShaded = base.useShaded;`;
  const replacement = `  let reflOrigin = specularStageRecords[recordIndex].base.reflOrigin;
  let reflDir = specularStageRecords[recordIndex].base.reflDir;
  let useShaded = specularStageRecords[recordIndex].base.useShaded;
  let h2 = traceScene(reflOrigin, reflDir);
    var leaf: SpecularContinuationLeaf;
    leaf.ro = reflOrigin;
    leaf.rd = reflDir;
    leaf.hit = h2;
    leaf.useShaded = useShaded;`;
  if (typeof code !== 'string' || code.split(old).length !== 2
      || !code.includes('array<SpecularCompactPixel>')) {
    throw new Error('Expected one canonical dry compact Specular Expand entry');
  }
  return code.replace(old, replacement);
}

export function transformCapture(bytes) {
  if (bytes.length < 16 || bytes.subarray(0, 8).toString() !== 'AIRSPC01') throw new Error('Capture framing');
  const jsonLength = bytes.readUInt32LE(8), payloadLength = bytes.readUInt32LE(12);
  if (jsonLength > 16 * 1024 * 1024 || bytes.length !== 16 + jsonLength + payloadLength) throw new Error('Capture extent');
  const metadata = JSON.parse(bytes.subarray(16, 16 + jsonLength));
  if (metadata.transport?.plan?.recordStride !== 384) throw new Error('Expected dry Specular ABI');
  const stages = metadata.manifest?.stages?.filter(s => s.id === 'specularExpand');
  if (stages?.length !== 1) throw new Error('Expand identity');
  stages[0].code = indexedSpecularBase(stages[0].code);
  const json = Buffer.from(JSON.stringify(metadata));
  const header = Buffer.from(bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, bytes.subarray(16 + jsonLength)]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw new Error('Usage: SOURCE.airspc NEW.airspc');
  writeFileSync(process.argv[3], transformCapture(readFileSync(process.argv[2])), { flag: 'wx' });
}
