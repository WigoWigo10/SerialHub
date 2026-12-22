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
const { chunkText, startBlocker, looksVirtual, sameVirtualPair } = await import(pathToFileURL(join(directory, 'serialTraffic.mjs')).href);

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

const pair = (port_name, end) => ({ port_name, product: `com0com - serial port emulator ${end}`, manufacturer: 'Vyacheslav Frolov' });

test('virtual pair hints come only from enumeration metadata', () => {
  assert.equal(looksVirtual(pair('COM21', 'CNCB0')), true);
  assert.equal(looksVirtual({ port_name: 'COM58', product: 'USB-Enhanced-SERIAL CH343', manufacturer: 'wch.cn' }), false);
  // Unknown metadata is not evidence of a virtual port.
  assert.equal(looksVirtual({ port_name: 'COM9', product: '', manufacturer: '' }), false);
  assert.equal(looksVirtual(undefined), false);
});

test('opposite ends of the same com0com pair are detected; other pairs are not', () => {
  assert.equal(sameVirtualPair(pair('COM20', 'CNCA0'), pair('COM21', 'CNCB0')), true);
  assert.equal(sameVirtualPair(pair('COM20', 'CNCA0'), pair('COM31', 'CNCB1')), false);
  assert.equal(sameVirtualPair(pair('COM20', 'CNCA0'), pair('COM22', 'CNCA0')), false);
  assert.equal(sameVirtualPair(pair('COM20', 'CNCA0'), { port_name: 'COM58', product: 'CH343' }), false);
});

test('interception start refuses a loop between both ends of one virtual pair', () => {
  const ports = [pair('COM20', 'CNCA0'), pair('COM21', 'CNCB0'), { port_name: 'COM58', product: 'USB-Enhanced-SERIAL CH343' }];
  const base = { ...ready, available: ports.map(port => port.port_name), ports };
  assert.deepEqual(startBlocker({ ...base, a: { portName: 'COM20', baudRate: 115200 }, b: { portName: 'COM21', baudRate: 115200 } }), { key: 'bridge_virtual_loop' });
  assert.equal(startBlocker({ ...base, a: { portName: 'COM58', baudRate: 115200 }, b: { portName: 'COM21', baudRate: 115200 } }), undefined);
  // Without metadata, the check cannot confirm a loop and does not block.
  assert.equal(startBlocker({ ...ready, a: { portName: 'COM5', baudRate: 1 }, b: { portName: 'COM7', baudRate: 1 } }), undefined);
});

test('device-ID pair data identifies renamed com0com ends without a product name', () => {
  // As listed on Windows 11: COM15/COM26 carry no product; the pair comes from COM0COM\PORT\CNCA1/CNCB1.
  const com15 = { port_name: 'COM15', product: '', manufacturer: '', virtual_pair: { pair: 1, end: 'A' } };
  const com26 = { port_name: 'COM26', product: '', manufacturer: '', virtual_pair: { pair: 1, end: 'B' } };
  const cncb0 = { port_name: 'CNCB0', product: '', manufacturer: '', virtual_pair: { pair: 0, end: 'B' } };
  assert.equal(looksVirtual(com26), true);
  assert.equal(sameVirtualPair(com15, com26), true);
  assert.equal(sameVirtualPair(com15, cncb0), false);
  const ports = [com15, com26, { port_name: 'COM58', product: 'USB-Enhanced-SERIAL CH343 (COM58)' }];
  const base = { ...ready, available: ports.map(port => port.port_name), ports };
  assert.deepEqual(startBlocker({ ...base, a: { portName: 'COM15', baudRate: 115200 }, b: { portName: 'COM26', baudRate: 115200 } }), { key: 'bridge_virtual_loop' });
  assert.equal(startBlocker({ ...base, a: { portName: 'COM58', baudRate: 115200 }, b: { portName: 'COM26', baudRate: 115200 } }), undefined);
});
