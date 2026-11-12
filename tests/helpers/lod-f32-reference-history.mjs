import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const text=url=>readFileSync(url,'utf8').replaceAll('\r\n','\n');
const sha=value=>createHash('sha256').update(value).digest('hex');
function fixture(name,expected){
  const source=text(new URL('../fixtures/lod-f32-reference-history/'+name,import.meta.url));
  assert.equal(sha(source),expected,'Immutable pre-f64 reference source');return source;
}
for(const [name,expected]of [
  ['f32-coordinate-interval.mjs','d273c8327510c278f5cad20166d6577f99c255baac428f42bc5149d78cc4621b'],
  ['radial-altitude-envelope.mjs','b6c56f5b961c4568d95cf8943aea1bf49812821eb0e890b43ed54e551b02c940'],
  ['radial-altitude-reference-error.mjs','b997b85a85c4faa855e2fe6576733a79ec54047169d90f0f3c4ed603eabe3965'],
  ['height-envelope.mjs','a8d6a5a8089cf7bc98affa7ea3baaf70c153efd26870606bf21eecd05198aaaf'],
])assert.equal(sha(text(new URL('../../engine/world/'+name,import.meta.url))),expected);
const data=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const world=name=>new URL('../../engine/world/'+name,import.meta.url).href;
const motion=fixture('motion.mjs.txt','eb91005308e3f46ad9a922e47d7a2c840852366e5457900fc3c884d23b07f48c')
  .replace('../world/f32-coordinate-interval.mjs',world('f32-coordinate-interval.mjs'));
let packed=fixture('packed.mjs.txt','c01df29d2cd10cdb850b9d9ee194c56fe30ccc6d02e089529b284ca7b7b4643c');
for(const name of ['f32-coordinate-interval.mjs','radial-altitude-envelope.mjs','radial-altitude-reference-error.mjs'])
  packed=packed.replace('../world/'+name,world(name));
packed=packed.replace('./lod-altitude-reference-motion.mjs',data(motion));
export const boundHistoricalPackedMotion=(await import(data(packed))).boundPackedLodAltitudeMotion;
