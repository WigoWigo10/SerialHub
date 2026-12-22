import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.serial-macros-test-'));
after(() => rm(directory, { recursive: true, force: true }));
for (const [source, name] of [['src/lib/serialActions.ts', 'serialActions.mjs'], ['src/lib/serialMacros.ts', 'serialMacros.mjs'], ['src/lib/checksum.ts', 'checksum.mjs']]) {
  const input = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
    .replace("'./serialActions'", "'./serialActions.mjs'")
    .replace("'./checksum'", "'./checksum.mjs'");
  await writeFile(join(directory, name), code);
}
const { validateMacro, macroPayload, macroByteCount, sanitizeMacros, runMacro, MACRO_LIMIT } = await import(pathToFileURL(join(directory, 'serialMacros.mjs')).href);

const macro = (extra = {}) => ({ id: 'a', name: 'Ping', format: 'TXT', content: 'AT', lineEnding: 'CRLF', repeat: null, ...extra });

test('macro payload uses exact text or HEX bytes plus line ending', () => {
  assert.deepEqual(macroPayload(macro()), { kind: 'text', content: 'AT\r\n' });
  const hex = macroPayload(macro({ format: 'HEX', content: '55 AA 01', lineEnding: 'LF' }));
  assert.equal(hex.kind, 'bytes');
  assert.deepEqual(Array.from(hex.bytes), [0x55, 0xaa, 0x01, 0x0a]);
  assert.equal(macroByteCount(macro({ content: 'é', lineEnding: 'NONE' })), 2);
});

test('invalid macros are rejected with a specific reason and produce no payload', () => {
  assert.equal(validateMacro(macro({ name: '  ' })), 'name');
  assert.equal(validateMacro(macro({ content: '' })), 'content');
  assert.equal(validateMacro(macro({ format: 'HEX', content: '0G' })), 'hex');
  assert.equal(validateMacro(macro({ repeat: { intervalMs: 50, count: 5 } })), 'interval');
  assert.equal(validateMacro(macro({ repeat: { intervalMs: 500, count: 0 } })), 'count');
  assert.equal(validateMacro(macro({ repeat: { intervalMs: 500, count: 1001 } })), 'count');
  assert.equal(macroPayload(macro({ format: 'HEX', content: 'F' })), null);
});

test('persisted macros are sanitized: malformed, duplicated and excess entries dropped', () => {
  const many = Array.from({ length: 12 }, (_, i) => macro({ id: `m${i}` }));
  const result = sanitizeMacros([null, 'x', macro({ id: '' }), macro({ id: 'm0', format: 'BIN' }), ...many, macro({ id: 'm1' })]);
  assert.equal(result.length, MACRO_LIMIT);
  assert.deepEqual(result.map(item => item.id), many.slice(0, 9).map(item => item.id));
  assert.deepEqual(sanitizeMacros({ not: 'array' }), []);
  assert.deepEqual(sanitizeMacros([macro({ id: '__proto__' })])[0].id, '__proto__');
});

test('repetition sends exactly count times with waits in between', async () => {
  const sends = [], waits = [];
  const sent = await runMacro(macro({ repeat: { intervalMs: 250, count: 3 } }), {
    send: async payload => { sends.push(payload.content); }, cancelled: () => false, wait: async ms => { waits.push(ms); },
  });
  assert.equal(sent, 3);
  assert.deepEqual(sends, ['AT\r\n', 'AT\r\n', 'AT\r\n']);
  assert.deepEqual(waits, [250, 250]);
});

test('repetition stops on cancel and on the first failed send', async () => {
  let stop = false, count = 0;
  const sent = await runMacro(macro({ repeat: { intervalMs: 100, count: 10 } }), {
    send: async () => { if (++count === 2) stop = true; }, cancelled: () => stop, wait: async () => {},
  });
  assert.equal(sent, 2);
  let attempts = 0;
  await assert.rejects(runMacro(macro({ repeat: { intervalMs: 100, count: 10 } }), {
    send: async () => { if (++attempts === 3) throw new Error('2/4 bytes aceitos'); }, cancelled: () => false, wait: async () => {},
  }), /2\/4 bytes/);
  assert.equal(attempts, 3);
});

test('HEX macros can append a checksum before the line ending; old macros stay valid', () => {
  const modbus = macroPayload(macro({ format: 'HEX', content: '01 03 00 00 00 0A', lineEnding: 'NONE', checksum: { algorithm: 'crc16-modbus', swap: false } }));
  assert.deepEqual(Array.from(modbus.bytes), [0x01, 0x03, 0x00, 0x00, 0x00, 0x0a, 0xc5, 0xcd]);
  const swapped = macroPayload(macro({ format: 'HEX', content: '01 03 00 00 00 0A', lineEnding: 'CRLF', checksum: { algorithm: 'crc16-modbus', swap: true } }));
  assert.deepEqual(Array.from(swapped.bytes).slice(-4), [0xcd, 0xc5, 0x0d, 0x0a]);
  assert.equal(validateMacro(macro({ checksum: { algorithm: 'sum8', swap: false } })), 'checksum', 'TXT never carries a checksum');
  const old = { id: 'old', name: 'Old', format: 'HEX', content: '01', lineEnding: 'NONE', repeat: null };
  const kept = sanitizeMacros([old, { ...old, id: 'crc', checksum: { algorithm: 'crc32', swap: false } },
    { ...old, id: 'bad', checksum: { algorithm: 'md5', swap: false } }, { ...old, id: 'none', checksum: null }]);
  assert.deepEqual(kept.map(item => item.id), ['old', 'crc', 'none']);
  assert.equal('checksum' in kept[0], false);
  assert.deepEqual(kept[1].checksum, { algorithm: 'crc32', swap: false });
  assert.equal(macroByteCount(kept[1]), 5);
});
