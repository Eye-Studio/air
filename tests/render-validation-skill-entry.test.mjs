import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../skills/air-render-validation/', import.meta.url);
const read = (file) => readFileSync(new URL(file, root), 'utf8').replace(/\r\n/g, '\n');
const ledgerName = 'implementation-ledger-through-20261110.md';

test('render validation entry is concise with valid simple YAML metadata and ledger routing', () => {
  const entry = read('SKILL.md');
  assert.ok(entry.trimEnd().split('\n').length <= 120, 'entry exceeds 120 lines');
  // This entry deliberately uses only two scalar YAML fields, no YAML dependency.
  const metadata = /^---\nname: ([a-z0-9-]+)\ndescription: ("[^"\n]+")\n---\n/.exec(entry);
  assert.ok(metadata, 'expected opening YAML name/quoted-description frontmatter');
  assert.equal(metadata[1], 'air-render-validation');
  assert.ok(JSON.parse(metadata[2]).length > 0, 'description must be nonempty');
  assert.ok(entry.includes('](' + ledgerName + ')'), 'historical ledger must be discoverable');
});

test('dated ledger retains the complete original LF-normalized entrypoint', () => {
  const ledger = read(ledgerName);
  const marker = '<!-- BEGIN ORIGINAL SKILL.MD (LF-NORMALIZED) -->\n';
  const start = ledger.indexOf(marker);
  assert.ok(start >= 0, 'missing original-payload boundary');
  assert.equal(ledger.indexOf(marker, start + marker.length), -1, 'ambiguous payload boundary');
  const original = ledger.slice(start + marker.length);
  // Pinned before the refactor, including original frontmatter and final newline.
  const expected = '2f145be28bd3dd11b7b1bfee563f0a6f8b91810b2eb69fec6154a05f1dbf7c45';
  assert.equal(createHash('sha256').update(original).digest('hex'), expected);
  assert.ok(ledger.slice(0, start).includes('2026-11-10'), 'archive must be dated');
});
