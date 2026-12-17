import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.system-stats-test-'));
after(() => rm(directory, { recursive: true, force: true }));
const transpile = async (source, target, rewrite = s => s) => {
  const input = await readFile(new URL(source, import.meta.url), 'utf8');
  const output = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  await writeFile(join(directory, target), rewrite(output));
};
await transpile('../src/lib/systemStats.ts', 'systemStats.mjs');
await transpile('../src/stores/systemStatsStore.ts', 'systemStatsStore.mjs', s => s.replace("'../lib/systemStats'", "'./systemStats.mjs'"));
const m = await import(pathToFileURL(join(directory, 'systemStats.mjs')).href);
const { useSystemStatsStore } = await import(pathToFileURL(join(directory, 'systemStatsStore.mjs')).href);

const iface = (name, rx, tx) => ({ name, rx_bytes_per_second: rx, tx_bytes_per_second: tx });

test('CPU history keeps the newest CPU_HISTORY samples in order', () => {
  let history = [];
  for (let i = 0; i < m.CPU_HISTORY + 5; i++) history = m.appendCpuSample(history, i);
  assert.equal(history.length, m.CPU_HISTORY);
  assert.equal(history[0], 5);
  assert.equal(history.at(-1), m.CPU_HISTORY + 4);
});

test('non-finite CPU readings are ignored without copying the history', () => {
  const history = [1, 2];
  assert.equal(m.appendCpuSample(history, Number.NaN), history);
  assert.equal(m.appendCpuSample(history, Infinity), history);
  assert.deepEqual(m.appendCpuSample(history, 3), [1, 2, 3]);
  assert.deepEqual(history, [1, 2], 'input is not mutated');
});

test('interfaces with traffic come first by rate; idle and unmeasured ones are grouped by name', () => {
  const { active, idle } = m.splitInterfaces([
    iface('Wi-Fi', 100, 50), iface('vEthernet', 0, 0), iface('Ethernet', 2000, 0),
    iface('Loopback', null, null), iface('Bluetooth PAN', 0, 10),
  ]);
  assert.deepEqual(active.map(i => i.name), ['Ethernet', 'Wi-Fi', 'Bluetooth PAN']);
  assert.deepEqual(idle.map(i => i.name), ['Loopback', 'vEthernet']);
  assert.deepEqual(m.splitInterfaces([]), { active: [], idle: [] });
});

test('store keeps the last reading and history across consumers (survives leaving the Painel)', () => {
  const base = { mem_used: 1, mem_total: 2, net_name: 'x', bt_detected: false };
  const store = useSystemStatsStore;
  assert.equal(store.getState().stats, null);
  store.getState().apply({ ...base, cpu_load: 10 });
  store.getState().apply({ ...base, cpu_load: 20 });
  store.getState().apply({ ...base, cpu_load: Number.NaN });
  assert.ok(Number.isNaN(store.getState().stats.cpu_load), 'latest reading is still kept');
  assert.deepEqual(store.getState().cpuHistory, [10, 20]);
});
