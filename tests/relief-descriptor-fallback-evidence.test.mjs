import test from 'node:test';
import { assertCompileArms, assertRejectedFirstControl } from './helpers/dawn-compile-evidence.mjs';

const root = new URL('../docs/evidence/relief-descriptor-fallback-20261107/', import.meta.url);
const binary = '58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f';

test('actual same-package compile records retain positive provenance, limits and no image acceptance', () => {
  assertCompileArms(root, binary);
});

test('first comparison fails fixed gate; absent after/native runs cannot become acceptance', () => {
  assertRejectedFirstControl(assertCompileArms(root, binary), 27470.6755, 32730.6364);
});
