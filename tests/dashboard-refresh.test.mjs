import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.dashboard-test-'));
after(() => rm(directory, { recursive: true, force: true }));
for (const [source, name] of [
  ['src/lib/dashboardRefresh.ts', 'dashboardRefresh.mjs'],
  ['src/stores/settingsStore.ts', 'settingsStore.mjs'],
  ['src/lib/themeTransition.ts', 'themeTransition.mjs'],
]) {
  const input = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(input, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText.replace('../lib/themeTransition', './themeTransition.mjs');
  await writeFile(join(directory, name), code);
}
const { animateValue, DASHBOARD_BAR_ANIMATION_MS, DASHBOARD_BAR_MAX_HZ } =
  await import(pathToFileURL(join(directory, 'dashboardRefresh.mjs')).href);

function fakeClock() {
  let time = 0;
  let id = 0;
  const callbacks = new Map();
  return {
    callbacks,
    now: () => time,
    request: (callback) => { callbacks.set(++id, callback); return id; },
    cancel: (key) => callbacks.delete(key),
    tick: (nextTime) => {
      time = nextTime;
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pending) callback(time);
    },
  };
}

test('animation never exceeds the 120 Hz ceiling and preserves endpoints', () => {
  const clock = fakeClock();
  const values = [];
  animateValue(0, 100, value => values.push(value), clock);
  for (let time = 1; time <= DASHBOARD_BAR_ANIMATION_MS; time++) clock.tick(time);
  assert.equal(DASHBOARD_BAR_MAX_HZ, 120);
  assert.ok(values.length <= Math.ceil(DASHBOARD_BAR_MAX_HZ * DASHBOARD_BAR_ANIMATION_MS / 1000));
  assert.equal(values.at(-1), 100);
  assert.ok(values.every(value => value >= 0 && value <= 100));
  assert.equal(clock.callbacks.size, 0);
});

test('follows every display callback below the ceiling', () => {
  const clock = fakeClock();
  const values = [];
  animateValue(100, 0, value => values.push(value), clock);
  for (const time of [17, 34, 51, DASHBOARD_BAR_ANIMATION_MS]) clock.tick(time);
  assert.equal(values.length, 4);
  assert.equal(values.at(-1), 0);
});

test('cancellation removes scheduled work and invalidates a late callback', () => {
  const clock = fakeClock();
  const values = [];
  const cancel = animateValue(0, 100, value => values.push(value), clock);
  const pending = [...clock.callbacks.values()][0];
  clock.tick(20);
  cancel();
  const count = values.length;
  pending(500);
  assert.equal(values.length, count);
  assert.equal(clock.callbacks.size, 0);
});

test('unchanged values do not schedule animation', () => {
  const clock = fakeClock();
  animateValue(20, 20, () => assert.fail('Unexpected update'), clock)();
  assert.equal(clock.callbacks.size, 0);
});

test('the memory bar settles within 160 ms and stays idle until the next sample', () => {
  const clock = fakeClock();
  const values = [];
  animateValue(24, 56, value => values.push(value), clock);
  clock.tick(20);
  clock.tick(160);
  assert.equal(values.at(-1), 56);
  assert.equal(clock.callbacks.size, 0);
  clock.tick(500);
  assert.equal(values.length, 2);
});

test('the removed refresh preference is no longer persisted and old saves are ignored', async () => {
  const entries = new Map();
  globalThis.localStorage = {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
  const { useSettingsStore: store } = await import(pathToFileURL(join(directory, 'settingsStore.mjs')).href);
  entries.set('serialhub-settings', JSON.stringify({ state: { dashboardRefreshRate: 120, viewMode: 'HEX' }, version: 1 }));
  await store.persist.rehydrate();
  assert.equal(store.getState().viewMode, 'HEX');
  assert.equal(Object.hasOwn(store.getState(), 'dashboardRefreshRate'), false);
  store.getState().setViewMode('ASCII');
  assert.equal(Object.hasOwn(JSON.parse(entries.get('serialhub-settings')).state, 'dashboardRefreshRate'), false);
});
