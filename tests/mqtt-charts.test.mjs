import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.mqtt-charts-'));
after(() => rm(directory, { recursive: true, force: true }));
const input = await readFile(new URL('../src/lib/mqttChartFormat.ts', import.meta.url), 'utf8');
await writeFile(join(directory, 'mqttChartFormat.mjs'),
  ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
const { formatAxisNumber, formatClock, timeTicks } = await import(pathToFileURL(join(directory, 'mqttChartFormat.mjs')).href);

test('Y axis numbers stay short without losing small magnitudes', () => {
  assert.equal(formatAxisNumber(21, 'en-US'), '21');
  assert.equal(formatAxisNumber(21.456, 'en-US'), '21.46');
  assert.equal(formatAxisNumber(101850, 'en-US'), '101.9K');
  assert.equal(formatAxisNumber(0.001234, 'en-US'), '0.00123');
  assert.equal(formatAxisNumber(0, 'en-US'), '0');
  assert.equal(formatAxisNumber(NaN), '');
  assert.ok(formatAxisNumber(101850, 'en-US').length <= 7);
});

test('clock is 24 h HH:MM:SS', () => {
  const ms = new Date(2026, 0, 1, 15, 4, 5).getTime();
  assert.match(formatClock(ms), /^15:04:05$/);
});

test('time ticks are distinct whole seconds inside the domain', () => {
  const base = new Date(2026, 0, 1, 0, 0, 0).getTime();
  const ticks = timeTicks(base + 200, base + 12_800);
  assert.ok(ticks.length >= 2 && ticks.length <= 4);
  assert.equal(new Set(ticks.map(formatClock)).size, ticks.length);
  for (const tick of ticks) { assert.equal(tick % 1000, 0); assert.ok(tick >= base + 200 && tick <= base + 12_800); }
  assert.deepEqual(timeTicks(base + 100, base + 900), [base + 900]);
  assert.deepEqual(timeTicks(5, 1), []);
});
