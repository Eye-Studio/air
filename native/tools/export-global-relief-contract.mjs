import { writeFileSync } from 'node:fs';
import { GLOBAL_RELIEF_CONTRACT } from '../../engine/terrain/global-relief-contract.mjs';

const lines = Object.entries(GLOBAL_RELIEF_CONTRACT).map(([name, value]) => {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) throw Error('Invalid relief contract name');
  if (typeof value === 'string') return `pub const ${name}: &str = ${JSON.stringify(value)};`;
  if (!Number.isSafeInteger(value)) throw Error('Invalid relief contract value');
  const type = name === 'MIN_BODY_RADIUS_M' ? 'f64'
    : name === 'MIN_HEIGHT_M' || name === 'MAX_HEIGHT_M' ? 'f32' : 'usize';
  if (type === 'usize' && value < 0) throw Error('Invalid unsigned relief contract value');
  return `pub const ${name}: ${type} = ${value}${type === 'usize' ? '' : '.0'};`;
});
if (!process.argv[2]) throw Error('Expected output path');
writeFileSync(process.argv[2], '// Generated from shared global-relief-contract.mjs.\n' + lines.join('\n') + '\n');
