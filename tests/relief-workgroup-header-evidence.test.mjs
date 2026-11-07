import test from 'node:test';
import { assertCompileArms, assertRejectedFirstControl } from './helpers/dawn-compile-evidence.mjs';

const root = new URL('../docs/evidence/relief-workgroup-header-20261107/', import.meta.url);
const binary = '58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f';

test('actual workgroup candidate and reference retain compiler and owned-job provenance', () => {
  assertCompileArms(root, binary);
});
test('workgroup candidate fails first fixed compile gate without claiming runtime acceptance', () => {
  assertRejectedFirstControl(assertCompileArms(root, binary), 26321.5003, 35159.275499999996);
});
