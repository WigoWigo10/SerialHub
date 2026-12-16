import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.serial-traffic-'));
after(() => rm(directory, { recursive: true, force: true }));
const input = await readFile(new URL('../src/lib/serialTraffic.ts', import.meta.url), 'utf8');
await writeFile(join(directory, 'serialTraffic.mjs'),
  ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
const { chunkText, startBlocker } = await import(pathToFileURL(join(directory, 'serialTraffic.mjs')).href);

test('chunk text shows control characters instead of hiding them', () => {
  assert.deepEqual(chunkText([0x4f, 0x4b, 0x0d, 0x0a]), { text: 'OK\\r\\n', invalid: false, incomplete: false });
  assert.equal(chunkText([0x09, 0x00, 0x1b, 0x7f]).text, '\\t\\0\\x1B\\x7F');
  assert.deepEqual(chunkText([0xc3, 0xa1]), { text: 'á', invalid: false, incomplete: false });
});

test('a UTF-8 character split across chunks is reported, not merged', () => {
  const first = chunkText([0x41, 0xc3]);
  assert.deepEqual(first, { text: 'A', invalid: false, incomplete: true });
  // O bloco seguinte, isolado, começa com byte de continuação: inválido por si só.
  assert.equal(chunkText([0xa1, 0x42]).invalid, true);
});

test('invalid bytes in the middle of a chunk are marked', () => {
  const result = chunkText([0x41, 0xff, 0x42]);
  assert.equal(result.invalid, true);
  assert.equal(result.text, 'A�B');
});

const ready = { statusKnown: true, serialConnected: false, available: ['COM5', 'COM7'],
  a: { portName: 'COM5', baudRate: 115200 }, b: { portName: 'COM7', baudRate: 9600 } };

test('start blocker reports the first thing the user must fix', () => {
  assert.equal(startBlocker(ready), undefined);
  assert.deepEqual(startBlocker({ ...ready, statusKnown: false }), { key: 'bridge_waiting_status' });
  assert.deepEqual(startBlocker({ ...ready, serialConnected: true }), { key: 'bridge_serial_busy' });
  assert.deepEqual(startBlocker({ ...ready, a: { portName: '', baudRate: 1 } }), { key: 'bridge_need_port', side: 'A' });
  assert.deepEqual(startBlocker({ ...ready, b: { portName: 'COM9', baudRate: 1 } }), { key: 'bridge_port_missing', side: 'B' });
  assert.deepEqual(startBlocker({ ...ready, b: { portName: 'COM5', baudRate: 1 } }), { key: 'bridge_same_port' });
  assert.deepEqual(startBlocker({ ...ready, b: { portName: 'COM7', baudRate: 0 } }), { key: 'bridge_invalid_baud', side: 'B' });
  assert.deepEqual(startBlocker({ ...ready, a: { portName: 'COM5', baudRate: 1.5 } }), { key: 'bridge_invalid_baud', side: 'A' });
  assert.deepEqual(startBlocker({ ...ready, a: { portName: 'COM5', baudRate: 4294967296 } }), { key: 'bridge_invalid_baud', side: 'A' });
});
