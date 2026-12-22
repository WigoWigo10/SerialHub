import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.terminal-search-'));
after(() => rm(directory, { recursive: true, force: true }));
const input = await readFile(new URL('../src/lib/terminalSearch.ts', import.meta.url), 'utf8');
await writeFile(join(directory, 'terminalSearch.mjs'),
  ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
const { compileSearch, logicalLines, filterLines } = await import(pathToFileURL(join(directory, 'terminalSearch.mjs')).href);

const query = (text, extra = {}) => ({ text, regex: false, caseSensitive: false, hex: false, ...extra });

test('empty query does nothing; plain text is literal and case-insensitive by default', () => {
  assert.equal(compileSearch(query('')), null);
  assert.equal(compileSearch(query('   ')), null);
  const plain = compileSearch(query('E (12) a.b*'));
  assert.equal(plain.ok, true);
  assert.equal(plain.pattern.test('e (12) A.B*'), true);
  // Regex characters are literal outside regex mode.
  assert.equal(plain.pattern.test('E (12) aXb'), false);
  assert.equal(compileSearch(query('Erro', { caseSensitive: true })).pattern.test('erro'), false);
});

test('regex mode reports invalid expressions and patterns that match empty text', () => {
  const level = compileSearch(query('^[EW] \\(\\d+\\)', { regex: true }));
  assert.equal(level.ok, true);
  assert.equal(level.pattern.test('W (458940) httpd_uri: 404'), true);
  assert.equal(level.pattern.test('I (23) boot'), false);
  assert.deepEqual(compileSearch(query('([', { regex: true })), { ok: false, error: 'invalid_regex' });
  for (const empty of ['.*', 'a*', '^', '(x)?'])
    assert.deepEqual(compileSearch(query(empty, { regex: true })), { ok: false, error: 'empty_match' });
});

test('HEX mode accepts compact or spaced bytes and matches the presented "0D 0A" form', () => {
  for (const text of ['0d0a', '0D 0A', ' 0d   0a ']) {
    const hex = compileSearch(query(text, { hex: true }));
    assert.equal(hex.ok, true, text);
    assert.equal(hex.source, '0D\\s+0A');
    assert.equal(hex.pattern.test('45 0D 0A 49'), true);
    // Byte boundaries matter: "4D 0A" does not contain the byte 0D.
    assert.equal(hex.pattern.test('4D 0A'), false);
  }
  for (const bad of ['0d0', 'zz', '0x0d'])
    assert.deepEqual(compileSearch(query(bad, { hex: true })), { ok: false, error: 'invalid_hex' });
  // Regex stays available in HEX mode.
  assert.equal(compileSearch(query('0D \\w\\w', { hex: true, regex: true })).ok, true);
});

test('visual wraps are joined so a pattern across the wrap is found', () => {
  const rows = [
    { text: 'I (23) boot: ESP-IDF v5.', wrapped: false },
    { text: '5.5 2nd stage', wrapped: true },
    { text: 'W (24) low heap', wrapped: false },
    { text: '', wrapped: false },
  ];
  const lines = logicalLines(rows);
  assert.deepEqual(lines.map(line => [line.row, line.text]), [
    [0, 'I (23) boot: ESP-IDF v5.5.5 2nd stage'], [2, 'W (24) low heap'], [3, ''],
  ]);
  const version = compileSearch(query('v5.5.5'));
  assert.equal(filterLines(lines, version, 'include').lines.length, 1);
});

test('filter keeps or hides matching lines and ignores blank lines', () => {
  const lines = logicalLines(['E (1) fail', '', 'I (2) ok', '   ', 'E (3) again', ''].map(text => ({ text, wrapped: false })));
  const errors = compileSearch(query('^E ', { regex: true }));
  const only = filterLines(lines, errors, 'include');
  assert.deepEqual(only.lines.map(line => line.text), ['E (1) fail', 'E (3) again']);
  assert.equal(only.total, 3);
  assert.deepEqual(filterLines(lines, errors, 'exclude').lines.map(line => line.text), ['I (2) ok']);
});

test('an incomplete last line is re-evaluated when the rest of it arrives', () => {
  const search = compileSearch(query('ERROR'));
  // The Serial read ended in the middle of the line.
  const partial = logicalLines([{ text: 'I (5) boot', wrapped: false }, { text: 'ERR', wrapped: false }]);
  assert.equal(filterLines(partial, search, 'include').lines.length, 0);
  const completed = logicalLines([{ text: 'I (5) boot', wrapped: false }, { text: 'ERROR 42', wrapped: false }]);
  assert.deepEqual(filterLines(completed, search, 'include').lines.map(line => line.text), ['ERROR 42']);
});
