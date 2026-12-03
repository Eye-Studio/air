import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  INDEXED_BMNG_QA_FIXTURE_PUBLIC_SITE,
  stageIndexedBmngQaFixture,
} from './helpers/indexed-bmng-qa-fixture-package.mjs';

/** Bounded QA install for two adjacent real z7 BMNG windows; not deployment or bulk pyramid sync. */
export async function prepareIndexedBmngQaFixture(destination, {
  site = INDEXED_BMNG_QA_FIXTURE_PUBLIC_SITE,
  fetch = globalThis.fetch,
} = {}) {
  if (typeof destination !== 'string' || destination.length === 0 || !isAbsolute(destination)) {
    throw Error('Expected absolute destination directory for tiles-lod QA fixture');
  }
  return stageIndexedBmngQaFixture({ destination, site, fetch });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const destination = process.argv[2];
  const site = process.argv[3] ?? INDEXED_BMNG_QA_FIXTURE_PUBLIC_SITE;
  if (!destination || !isAbsolute(destination)) {
    throw Error('Usage: node tools/prepare-indexed-bmng-qa-fixture.mjs <absolute-destination> [https://airengine.tech/]');
  }
  console.log(JSON.stringify(await prepareIndexedBmngQaFixture(destination, { site }), null, 2));
}