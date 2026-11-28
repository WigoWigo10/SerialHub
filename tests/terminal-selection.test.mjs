import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/terminalSelection.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020,
} });
const { extendTerminalSelection } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

test('starts at the visible edge and skips the blank row after the last output', () => {
  const visible = { first: 10, last: 30 };
  assert.deepEqual(extendTerminalSelection(-1, visible, 85), { anchor: 30, active: 30 });
  assert.deepEqual(extendTerminalSelection(1, visible, 85), { anchor: 10, active: 10 });
  assert.deepEqual(extendTerminalSelection(-1, visible, 25), { anchor: 25, active: 25 });
});

test('reverse direction shrinks the current range before crossing its anchor', () => {
  const visible = { first: 10, last: 30 };
  const previous = { anchor: 14, active: 12 };
  const extended = extendTerminalSelection(-1, visible, 30, { first: 12, last: 14 }, previous);
  assert.deepEqual(extended, { anchor: 14, active: 11 });
  const shrunk = extendTerminalSelection(1, visible, 30, { first: 11, last: 14 }, extended);
  assert.deepEqual(shrunk, previous);
  assert.deepEqual(extendTerminalSelection(1, visible, 30, { first: 14, last: 14 }, { anchor: 14, active: 14 }),
    { anchor: 14, active: 15 });
});

test('extends a replacement selection from its own edge and stops at retained history bounds', () => {
  const visible = { first: 0, last: 20 };
  const current = { first: 5, last: 8 };
  const stale = { anchor: 17, active: 1 };
  assert.deepEqual(extendTerminalSelection(-1, visible, 20, current, stale), { anchor: 8, active: 4 });
  assert.deepEqual(extendTerminalSelection(1, visible, 20, current, stale), { anchor: 5, active: 9 });
  assert.deepEqual(extendTerminalSelection(-1, visible, 20, { first: 0, last: 8 }), { anchor: 8, active: 0 });
  assert.deepEqual(extendTerminalSelection(1, visible, 20, { first: 8, last: 20 }), { anchor: 8, active: 20 });
});
