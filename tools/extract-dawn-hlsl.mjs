// Bounded extraction of one successful D3D12 dump; no shader rewriting.
import { open, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const check = (ok, message) => { if (!ok) throw Error(message); };
const sha = value => createHash('sha256').update(value).digest('hex');
const maxBytes = 16 * 1024 * 1024;
export function extractDawnHlsl(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= maxBytes, 'Bounded dump required');
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replaceAll('\r\n', '\n');
  const headers = ['/* Dumped generated HLSL */\n', '/* DXC compile flags */\n', '/* Dumped disassembled DXIL */\n'];
  const positions = headers.map(header => {
    check(source.split(header).length === 2, 'Exactly one complete DXC dump required');
    return source.indexOf(header);
  });
  check(positions[0] < positions[1] && positions[1] < positions[2], 'Dump section order');
  const hlsl = source.slice(positions[0] + headers[0].length, positions[1]);
  check(hlsl.trim() && hlsl.includes('void dawn_entry_point(') && !/^\s*#\s*include\b/m.test(hlsl), 'Standalone Dawn entry required');
  const flags = source.slice(positions[1] + headers[1].length, positions[2]).trim().split('\n');
  check(flags.join() === ['D3DCOMPILE_PACK_MATRIX_ROW_MAJOR', 'D3DCOMPILE_IEEE_STRICTNESS',
    'D3DCOMPILE_OPTIMIZATION_LEVEL3'].join(), 'Unsupported compiler flags');
  const dxil = source.slice(positions[2] + headers[2].length);
  const models = [...dxil.matchAll(/^!dx\.shaderModel = !\{!(\d+)\}$/gm)];
  check(models.length === 1, 'One DXIL shader-model reference required');
  const model = dxil.match(new RegExp(`^!${models[0][1]} = !\\{!"cs", i32 (\\d+), i32 (\\d+)\\}$`, 'm'));
  check(model && model[1] === '6', 'Compute shader model 6 required');
  return { hlsl, dxil, report: { dumpSHA256: sha(bytes), hlslSHA256: sha(hlsl), hlslBytes: Buffer.byteLength(hlsl),
    hlslLines: hlsl.split('\n').length, dxilLines: dxil.split('\n').length,
    target: `cs_${model[1]}_${model[2]}`, entryPoint: 'dawn_entry_point', compiler: 'DXC', flags,
    normalizedCRLF: true, compileOnly: true, image: false, fps: null } };
}

export function compareDawnDxil(dumpBytes, cliBytes) {
  const { dxil } = extractDawnHlsl(dumpBytes);
  check(Buffer.isBuffer(cliBytes) && cliBytes.length > 0 && cliBytes.length <= maxBytes, 'Bounded CLI disassembly required');
  const cli = new TextDecoder('utf-8', { fatal: true }).decode(cliBytes).replaceAll('\r\n', '\n').trim();
  const dawn = dxil.trim();
  return { identical: dawn === cli, dawnSHA256: sha(dawn), cliSHA256: sha(cli),
    normalizedCRLFAndOuterWhitespace: true, compileOnly: true, image: false, fps: null };
}

export async function readDawnDump(path) {
  const handle = await open(path, 'r');
  try {
    const stat = await handle.stat();
    check(stat.isFile() && stat.size > 0 && stat.size <= maxBytes, 'Bounded dump required');
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      check(bytesRead > 0, 'Truncated dump'); offset += bytesRead;
    }
    return extractDawnHlsl(bytes);
  } finally { await handle.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.argv.length === 4 && process.argv[2] !== process.argv[3], 'Usage: DUMP.log NEW.hlsl');
  const { hlsl, report } = await readDawnDump(process.argv[2]);
  await writeFile(process.argv[3], hlsl, { flag: 'wx' });
  console.log(JSON.stringify(report));
}
