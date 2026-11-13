import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { summarizeOrdinaryRocketProfile } from './helpers/ordinary-rocket-profile.mjs';

assert.equal(process.argv.length, 3,
  'Usage: node tools/summarize-ordinary-rocket-profile.mjs <downloaded-diagnostics.json>');
const report = JSON.parse(await readFile(process.argv[2], 'utf8'));
console.log(JSON.stringify(summarizeOrdinaryRocketProfile(report), null, 2));
