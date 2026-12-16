import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.ble-format-'));
after(() => rm(directory, { recursive: true, force: true }));
const input = await readFile(new URL('../src/lib/bleFormat.ts', import.meta.url), 'utf8');
await writeFile(join(directory, 'bleFormat.mjs'),
  ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
const { appendRetained, bytesToText, gattName, nextFailureStreak, errorDetail } =
  await import(pathToFileURL(join(directory, 'bleFormat.mjs')).href);

test('retention keeps the newest events and counts every removal', () => {
  let state = { values: [], dropped: 0 };
  state = appendRetained(state, [1, 2, 3], 4);
  assert.deepEqual(state, { values: [1, 2, 3], dropped: 0 });
  state = appendRetained(state, [4, 5, 6], 4);
  assert.deepEqual(state, { values: [3, 4, 5, 6], dropped: 2 });
  state = appendRetained(state, [7, 8, 9, 10, 11], 4);
  assert.deepEqual(state, { values: [8, 9, 10, 11], dropped: 7 });
  assert.equal(state.dropped + state.values.length, 11, 'retained plus dropped equals everything received');
});

test('text view decodes UTF-8 from the original bytes and flags invalid sequences', () => {
  assert.deepEqual(bytesToText([0x4f, 0x6c, 0xc3, 0xa1]), { text: 'Olá', invalid: false });
  const broken = bytesToText([0x41, 0xff, 0x42]);
  assert.equal(broken.invalid, true);
  assert.equal(broken.text, 'A�B');
  assert.deepEqual(bytesToText([]), { text: '', invalid: false });
});

test('SIG names only apply to UUIDs on the Bluetooth base', () => {
  assert.equal(gattName('0000180f-0000-1000-8000-00805f9b34fb'), 'Battery');
  assert.equal(gattName('00002A19-0000-1000-8000-00805F9B34FB'), 'Battery Level');
  assert.equal(gattName('0000ffe0-0000-1000-8000-00805f9b34fb'), undefined);
  assert.equal(gattName('6e400001-b5a3-f393-e0a9-e50e24dcca9e'), undefined);
  assert.equal(gattName('0000180f-0000-1000-8000-00805f9b34fc'), undefined);
  assert.equal(gattName('constructor'), undefined);
});

test('connection check only reports after consecutive transient failures', () => {
  let streak = 0;
  const reports = [];
  for (const failed of [true, true, false, true, true, true, true]) {
    const next = nextFailureStreak(streak, failed, 3);
    streak = next.streak;
    reports.push(next.report);
  }
  assert.deepEqual(reports, [false, false, false, false, false, true, false]);
});

test('unknown errors expose a readable detail when there is one', () => {
  assert.equal(errorDetail('adapter reset'), 'adapter reset');
  assert.equal(errorDetail(new Error('GATT 0x85')), 'GATT 0x85');
  assert.equal(errorDetail({ message: 'denied' }), 'denied');
  assert.equal(errorDetail({ code: 5 }), undefined);
  assert.equal(errorDetail('  '), undefined);
  assert.equal(errorDetail(undefined), undefined);
});
