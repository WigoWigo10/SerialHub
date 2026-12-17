import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.serial-monitor-test-'));
after(() => rm(directory, { recursive: true, force: true }));
for (const [source, name] of [
  ['src/lib/serialActions.ts', 'serialActions.mjs'], ['src/lib/serialPresentation.ts', 'serialPresentation.mjs'],
  ['src/lib/formatters.ts', 'formatters.mjs'],
]) {
  const input = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
    .replace("'./formatters'", "'./formatters.mjs'");
  await writeFile(join(directory, name), code);
}
const { parseHexBytes, lineEndingBytes, sendSerialBytes, flattenPastedJson } = await import(pathToFileURL(join(directory, 'serialActions.mjs')).href);
const { formatTimeBadge } = await import(pathToFileURL(join(directory, 'serialPresentation.mjs')).href);

test('HEX input accepts spaced, packed and 0x-prefixed pairs as raw bytes', () => {
  for (const text of ['0A FF 00', '0aff00', '0x0A,0xFF;0x00', '  0A\tFF\n00 ']) {
    const result = parseHexBytes(text);
    assert.equal(result.ok, true, text);
    assert.deepEqual(Array.from(result.bytes), [0x0a, 0xff, 0x00], text);
  }
});

test('HEX input rejects invalid, odd and empty content without partial bytes', () => {
  assert.deepEqual(parseHexBytes('0A ZZ'), { ok: false, error: 'invalid', token: 'ZZ' });
  assert.deepEqual(parseHexBytes('0A F'), { ok: false, error: 'odd' });
  assert.deepEqual(parseHexBytes('   '), { ok: false, error: 'empty' });
  assert.deepEqual(parseHexBytes('0x'), { ok: false, error: 'empty' });
  assert.equal(parseHexBytes('é1').ok, false);
});

test('line endings are appended as exact bytes', () => {
  assert.deepEqual(lineEndingBytes('NONE'), []);
  assert.deepEqual(lineEndingBytes('LF'), [0x0a]);
  assert.deepEqual(lineEndingBytes('CRLF'), [0x0d, 0x0a]);
});

test('byte send passes the exact bytes and refuses partial acceptance without resending', async () => {
  const calls = [];
  await sendSerialBytes(new Uint8Array([0x00, 0xff, 0x0d, 0x0a]), async content => { calls.push(content); return content.length; });
  assert.deepEqual(calls, [[0x00, 0xff, 0x0d, 0x0a]]);
  let attempts = 0;
  await assert.rejects(sendSerialBytes(new Uint8Array([1, 2, 3]), async () => { attempts++; return 2; }), /2\/3 bytes aceitos/);
  assert.equal(attempts, 1);
});

test('pasted JSON keeps its literal content: only newlines and indentation are removed', () => {
  const pasted = '{\n  "big": 12345678901234567890,\n  "f": 1.0,\n  "k": 1,\n  "k": 2,\n  "s": "a  b"\n}';
  assert.equal(flattenPastedJson(pasted), '{"big": 12345678901234567890,"f": 1.0,"k": 1,"k": 2,"s": "a  b"}');
  assert.equal(flattenPastedJson('[\r\n\t1,\r\n\t2\r\n]'), '[1,2]');
  assert.equal(flattenPastedJson('{"a":1}'), null, 'single line JSON is pasted as-is');
  assert.equal(flattenPastedJson('hello\nworld'), null, 'non JSON text is not altered');
});

test('terminal timestamp includes milliseconds', () => {
  assert.equal(formatTimeBadge(new Date(2026, 0, 2, 3, 4, 5, 7)), '03:04:05.007');
  assert.equal(formatTimeBadge(new Date(2026, 0, 2, 23, 59, 59, 999)), '23:59:59.999');
});
