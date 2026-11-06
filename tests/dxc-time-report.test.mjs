import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAX_REPORT_BYTES, analyzeDxcTimeReport, parseDxcTimeReport } from '../tools/analyze-dxc-time-report.mjs';

const first = '0.4000 (40.0%) 0.0000 (0.0%) 0.4000 (40.0%) 0.4000 (40.0%) Global Value Numbering';
const second = '0.6000 (60.0%) 0.0000 (0.0%) 0.6000 (60.0%) 0.6000 (60.0%) Global Value Numbering';
const total = '1.0000 (100.0%) 0.0000 (100.0%) 1.0000 (100.0%) 1.0000 (100.0%) Total';
const fixture = [
  '===-------------------------------------------------------------------------===',
  '... Pass execution timing report ...',
  '===-------------------------------------------------------------------------===',
  '',
  '---User Time--- --System Time-- --User+System-- ---Wall Time--- --- Name ---',
  first, second, total, '', '',
].join('\n');
const parse = (text) => parseDxcTimeReport(Buffer.from(text));
const cli = fileURLToPath(new URL('../tools/analyze-dxc-time-report.mjs', import.meta.url));
const actual = new URL('../.air-agents/dawn-solar-dxc-time-20261106/stdout.log', import.meta.url);

test('portable fixture retains every column, repeated row/order, printed Total and log SHA', () => {
  const report = parse(fixture);
  assert.equal(report.sourceSHA256, createHash('sha256').update(fixture).digest('hex'));
  assert.deepEqual(report.rows.map((r) => [r.index, r.name, r.wall.seconds]), [
    [0, 'Global Value Numbering', 0.4], [1, 'Global Value Numbering', 0.6],
  ]);
  assert.deepEqual(report.total.user, { seconds: 1, percent: 100 });
  assert.deepEqual(report.total.system, { seconds: 0, percent: 100 });
  assert.deepEqual(report.total.userSystem, { seconds: 1, percent: 100 });
  assert.equal(report.total.wall.seconds, 1);
  assert.deepEqual(report.topWallRows.map((r) => r.index), [1, 0]);
  assert.match(report.evidence, /CPU compiler pass timing; not GPU\/frame timing or proof of source cause/);
  assert.match(report.aggregation, /Do not add parent and child/);
});

test('semicolon-prefixed CRLF report and raw LF report give identical rows, different hashes', () => {
  const decorated = fixture.split('\n').map((line) => `; ${line}`).join('\r\n');
  assert.deepEqual(parse(decorated).rows, parse(fixture).rows);
  assert.notEqual(parse(decorated).sourceSHA256, parse(fixture).sourceSHA256);
});

test('rounding residuals are not asserted and parent/child names are not aggregated', () => {
  const report = parse(fixture.replace(first, first.replace('0.4000', '0.4001').replace('Global Value Numbering', 'Parent'))
    .replace(second, second.replace('Global Value Numbering', 'Child')));
  assert.equal(report.total.user.seconds, 1);
  assert.equal(report.rows[0].user.seconds, 0.4001);
  assert.equal(report.rows.length, 2);
});

for (const value of ['-0.1', '-0.0', '+1.0', 'NaN', 'Infinity', 'N/A', '--', '?', '1e309', '9'.repeat(310)]) {
  test(`reject invalid seconds ${value.slice(0, 20)}`, () => {
    assert.throws(() => parse(fixture.replace('0.4000', value)));
  });
}
for (const value of ['-1.0', '100.1', 'NaN', 'Infinity', '--', '?']) {
  test(`reject invalid percentage ${value}`, () => {
    assert.throws(() => parse(fixture.replace('40.0%', `${value}%`)));
  });
}

test('every timing column is validated, including Total', () => {
  for (const line of [first, total]) {
    for (let column = 0; column < 4; column++) {
      const tokens = line.split(/(?<=\)) /);
      tokens[column] = tokens[column].replace(/^\S+/, 'N/A');
      assert.throws(() => parse(fixture.replace(line, tokens.join(' '))));
    }
  }
});

const invalidTables = {
  empty: '',
  'missing Total': fixture.replace(total, ''),
  'truncated Total': fixture.replace(total, total.slice(0, -2)),
  'truncated cell': fixture.replace(first, first.slice(0, 14)),
  'missing header': fixture.replace(/---User Time---[^\n]+/, ''),
  'wrong column order': fixture.replace('---User Time---', '---Wall Time---'),
  'three columns': fixture.replace(first, first.replace('0.0000 (0.0%) ', '')),
  'five columns': fixture.replace(first, `0.0000 (0.0%) ${first}`),
  'missing name': fixture.replace(first, first.replace(' Global Value Numbering', '')),
  'unknown name': fixture.replace(first, first.replace('Global Value Numbering', '--')),
  'duplicate Total': fixture.replace(total, `${total}\n${total}`),
  'row after Total': `${fixture}${first}`,
  'multiple tables': `${fixture}\n${fixture}`,
  'empty table': fixture.replace(`${first}\n${second}\n`, ''),
  'Total percentage not 100': fixture.replace(total, total.replace('100.0%', '99.0%')),
  'garbage inside table': fixture.replace(first, `garbage\n${first}`),
  'unexpected suffix': `${fixture}compiler output`,
  'NUL byte': fixture.replace(first, `${first}\0`),
};
for (const [name, input] of Object.entries(invalidTables)) {
  test(`reject ${name}`, () => assert.throws(() => parse(input)));
}

test('bounded bytes and fatal UTF-8; exact cap accepted', () => {
  assert.throws(() => parseDxcTimeReport(Buffer.alloc(MAX_REPORT_BYTES + 1)), /4 MiB/);
  const bytes = Buffer.from(fixture);
  const padded = Buffer.concat([bytes, Buffer.alloc(MAX_REPORT_BYTES - bytes.length, 32)]);
  assert.equal(parseDxcTimeReport(padded).rows.length, 2);
  for (const invalid of [[0xc3, 0x28], [0xe2, 0x82], [0xc0, 0xaf]]) {
    assert.throws(() => parseDxcTimeReport(Buffer.concat([bytes, Buffer.from(invalid)])), /encoded data/);
  }
  assert.throws(() => parseDxcTimeReport(fixture), /UTF-8 bytes/);
});

test('top wall rows are bounded and equal-wall ties preserve original order', () => {
  const many = Array.from({ length: 12 }, (_, i) => first.replace('Global Value Numbering', `Pass ${i}`));
  const report = parse(fixture.replace(`${first}\n${second}`, many.join('\n')));
  assert.equal(report.rows.length, 12);
  assert.deepEqual(report.topWallRows.map((r) => r.index), Array.from({ length: 10 }, (_, i) => i));
});

test('CLI errors are nonzero and do not emit partial JSON', () => {
  for (const args of [[], ['missing-dxc-time-report.log'], ['one', 'two']]) {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /DXC time report:/);
  }
});

test('portable file reader and CLI success, oversized and malformed-file rejection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'air-dxc-time-'));
  const file = join(directory, 'report.log');
  try {
    await writeFile(file, fixture);
    assert.deepEqual(await analyzeDxcTimeReport(file), parse(fixture));
    const result = spawnSync(process.execPath, [cli, file], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim().split('\n').length, 1);
    assert.deepEqual(JSON.parse(result.stdout), parse(fixture));
    await writeFile(file, Buffer.alloc(MAX_REPORT_BYTES + 1, 32));
    await assert.rejects(analyzeDxcTimeReport(file), /4 MiB/);
    await writeFile(file, Buffer.from([0xc3, 0x28]));
    await assert.rejects(analyzeDxcTimeReport(file), /encoded data/);
    await writeFile(file, fixture.replace(total, ''));
    const malformed = spawnSync(process.execPath, [cli, file], { encoding: 'utf8' });
    assert.equal(malformed.status, 1);
    assert.equal(malformed.stdout, '');
    assert.match(malformed.stderr, /missing final Total/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TimeReport source contract remains explicit opt-in (source evidence only)', () => {
  const source = readFileSync(new URL('../native/tools/measure-dxc-source.ps1', import.meta.url), 'utf8');
  assert.match(source, /\[switch\]\$TimeReport/);
  assert.match(source, /if \(\$TimeReport\) \{ \$arguments \+= '-ftime-report' \}/);
  assert.equal((source.match(/-ftime-report/g) ?? []).length, 1);
  assert.equal((source.match(/timeReport = \[bool\]\$TimeReport/g) ?? []).length, 2);
});

test('optional retained actual report and CLI', { skip: !existsSync(actual) }, async () => {
  const report = await analyzeDxcTimeReport(actual);
  assert.equal(report.total.wall.seconds, 22.9001);
  assert.equal(report.total.user.seconds, 21);
  assert.equal(report.total.system.seconds, 1.5312);
  assert.equal(report.total.userSystem.seconds, 22.5312);
  assert.deepEqual(report.rows.filter((r) => r.name === 'Global Value Numbering').map((r) => r.wall.seconds), [2.528, 1.8019]);
  assert.equal(report.topWallRows[0].name, 'Jump Threading');
  assert.equal(report.topWallRows[0].wall.seconds, 7.3585);
  assert.equal(report.sourceSHA256, createHash('sha256').update(readFileSync(actual)).digest('hex'));
  const result = spawnSync(process.execPath, [cli, fileURLToPath(actual)], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim().split('\n').length, 1);
  assert.deepEqual(JSON.parse(result.stdout), report);
});
