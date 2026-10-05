import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

import { instrumentGlassContact } from '../../tools/glass-contact-diagnostic-source.mjs';
export { instrumentGlassContact };

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.length !== 5) throw new Error('glass-contact-diagnostic <contact.wgsl> <motion.wgsl> <output-prefix>');
  const result = instrumentGlassContact(fs.readFileSync(process.argv[2], 'utf8'), fs.readFileSync(process.argv[3], 'utf8'));
  fs.writeFileSync(`${process.argv[4]}-contact.wgsl`, result.contact);
  fs.writeFileSync(`${process.argv[4]}-motion.wgsl`, result.motion);
  fs.writeFileSync(`${process.argv[4]}-reasons.json`, JSON.stringify(result.reasons, null, 2));
}
