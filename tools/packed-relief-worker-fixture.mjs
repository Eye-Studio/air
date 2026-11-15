import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';

const out=resolve(process.argv[2]);await mkdir(out,{recursive:true});
const root=n=>new URL('../docs/evidence/'+n+'/',import.meta.url);
const e=loadRocketEvidence(root('composed-relief-controls-20261111'),[]);
const p=loadRocketEvidence(root('atmosphere-query-samples-complete-20261111'),[]);
const raw=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']);
const packet=new Float32Array(Uint8Array.from(raw).buffer),d=packet[15];
const frame=JSON.parse(e.blob(e.archive.cases.composed.files['probe/contexts.json']))[0];
const lat=Math.atan2(packet[d+24],packet[d+25])*180/Math.PI,lon=Math.atan2(packet[d+16],packet[d+18])*180/Math.PI;
await writeFile(join(out,'packet.bin'),raw,{flag:'wx'});
await writeFile(join(out,'descriptor.json'),JSON.stringify({frame,latitude:[lat-.005,lat+.005],longitude:[lon-.005,lon+.005],
  packetSHA256:createHash('sha256').update(raw).digest('hex')},null,2),{flag:'wx'});
console.log(JSON.stringify({out,bytes:raw.length}));
