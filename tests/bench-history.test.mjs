import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.bench-history-'));
after(() => rm(directory, { recursive: true, force: true }));
const options = { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } };
const compile = async path => ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), options).outputText;
await writeFile(join(directory, 'benchCapture.mjs'), await compile('../src/lib/benchCapture.ts'));
const storeFile = join(directory, 'store.mjs');
await writeFile(storeFile, (await compile('../src/stores/benchHistoryStore.ts')).replace('../lib/benchCapture', './benchCapture.mjs'));

const key = 'serialhub-bench-history';
const values = new Map();
let rejectWrites = false;
globalThis.localStorage = {
  getItem: name => values.get(name) ?? null,
  setItem: (name, value) => {
    if (rejectWrites) throw Error('Quota exceeded');
    values.set(name, value);
  },
};
let instance = 0;
const start = async () => (await import(`${pathToFileURL(storeFile).href}?restart=${++instance}`)).useBenchHistoryStore;
const capture = (id, path) => ({
  info: { id, path, mode: 'mqtt' }, duration_ms: 1200, metrics_samples: 0,
  counts: { serial_rx_chunks: 0, mqtt_messages: 10, serial_queue_drops: 0, mqtt_queue_drops: 0 },
  correlation: null,
});

test('restart restores the saved summary and duplicate UUIDs update the folder', async () => {
  values.clear();
  const original = capture('one', 'C:/captures/original');
  const moved = capture('one', 'C:/archive/moved');
  const initial = await start();
  initial.getState().add({ ...original, payload_bytes: [65, 66] });
  assert.deepEqual(JSON.parse(values.get(key)), { version: 1, summaries: [original] });

  const reopened = await start();
  assert.deepEqual(reopened.getState().summaries, [original]);
  reopened.getState().add(moved);
  assert.deepEqual((await start()).getState().summaries, [moved]);
  reopened.getState().remove('one');
  assert.deepEqual((await start()).getState().summaries, []);
});

test('local storage failure preserves the previously saved catalog and visible list', async () => {
  values.clear();
  const store = await start();
  const summary = capture('one', 'C:/captures/original');
  store.getState().add(summary);
  const saved = values.get(key);
  rejectWrites = true;
  try {
    store.getState().remove('one');
    assert.equal(store.getState().error, 'catalog_storage');
    assert.deepEqual(store.getState().summaries, [summary]);
    assert.equal(values.get(key), saved);
  } finally {
    rejectWrites = false;
  }
  store.getState().remove('one');
  assert.equal(store.getState().error, null);
});

test('unsupported, incomplete and corrupt catalogs are reported and preserved', async () => {
  const invalid = [
    '{incomplete',
    JSON.stringify({ version: 20, summaries: [] }),
    JSON.stringify({ version: 1, summaries: [{ ...capture('one', 'C:/captures/one'), counts: {} }] }),
  ];
  for (const stored of invalid) {
    values.set(key, stored);
    const store = await start();
    assert.deepEqual(store.getState().summaries, []);
    assert.equal(store.getState().error, 'catalog_invalid');
    store.getState().add(capture('two', 'C:/captures/two'));
    assert.equal(values.get(key), stored);
  }
});
