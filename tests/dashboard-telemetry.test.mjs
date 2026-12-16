import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.dashboard-telemetry-'));
after(() => rm(directory, { recursive: true, force: true }));
const input = await readFile(new URL('../src/lib/dashboardTelemetry.ts', import.meta.url), 'utf8');
await writeFile(join(directory, 'dashboardTelemetry.mjs'),
  ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
const { byteRates, formatDuration } = await import(pathToFileURL(join(directory, 'dashboardTelemetry.mjs')).href);

test('byte rate is the counter delta divided by elapsed seconds', () => {
  assert.equal(byteRates(null, { at: 1000, tx: 10, rx: 10 }), null);
  assert.deepEqual(byteRates({ at: 1000, tx: 100, rx: 0 }, { at: 3000, tx: 300, rx: 2048 }), { tx: 100, rx: 1024 });
  assert.deepEqual(byteRates({ at: 0, tx: 5, rx: 5 }, { at: 500, tx: 5, rx: 5 }), { tx: 0, rx: 0 });
});

test('byte rate never goes negative or divides by a non-positive interval', () => {
  assert.equal(byteRates({ at: 1000, tx: 500, rx: 500 }, { at: 2000, tx: 0, rx: 0 }), null);
  assert.equal(byteRates({ at: 1000, tx: 0, rx: 0 }, { at: 1000, tx: 10, rx: 10 }), null);
  assert.equal(byteRates({ at: 2000, tx: 0, rx: 0 }, { at: 1000, tx: 10, rx: 10 }), null);
});

test('duration is HH:MM:SS and tolerates invalid input', () => {
  assert.equal(formatDuration(0), '00:00:00');
  assert.equal(formatDuration(3_723_999), '01:02:03');
  assert.equal(formatDuration(360_000_000), '100:00:00');
  assert.equal(formatDuration(-5), '00:00:00');
  assert.equal(formatDuration(NaN), '00:00:00');
});
