import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.serial-reconnect-'));
after(() => rm(directory, { recursive: true, force: true }));
for (const [source, name] of [
  ['src/stores/settingsStore.ts', 'settingsStore.mjs'],
  ['src/lib/themeTransition.ts', 'themeTransition.mjs'],
  ['src/lib/statusBar.ts', 'statusBar.mjs'],
  ['src/lib/activityIndicators.ts', 'activityIndicators.mjs'],
]) {
  const input = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
    .replace('../lib/themeTransition', './themeTransition.mjs');
  await writeFile(join(directory, name), code);
}
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const load = name => import(pathToFileURL(join(directory, name)).href);
const { useSettingsStore: store, reconnectState } = await load('settingsStore.mjs');
const { describeSerial } = await load('statusBar.mjs');
const { serialIndicator } = await load('activityIndicators.mjs');

let revision = 100;
const snapshot = extra => ({ revision: ++revision, session_id: 1, connected: false, port_name: null, error: null, reconnecting: null, ...extra });
const waiting = { port_name: 'COM58', attempt: 2, deadline_ms: Date.now() + 300000 };

test('the store follows reconnection state from backend snapshots and rejects malformed or stale ones', () => {
  const apply = state => store.getState().applySerialConnection(state);
  apply(snapshot({ session_id: 1, connected: true, port_name: 'COM58' }));
  apply(snapshot({ session_id: 1, error: 'Acesso negado' }));
  assert.equal(store.getState().serialReconnecting, null);
  apply(snapshot({ session_id: 1, error: 'Acesso negado', reconnecting: waiting }));
  assert.deepEqual(store.getState().serialReconnecting, waiting);
  assert.equal(store.getState().serialError, 'Acesso negado', 'the reason stays visible while waiting');

  // An older revision cannot bring back or replace the state.
  const stale = { ...snapshot({ reconnecting: { ...waiting, attempt: 9 } }), revision: 1 };
  apply(stale);
  assert.equal(store.getState().serialReconnecting.attempt, 2);

  apply(snapshot({ session_id: 2, connected: true, port_name: 'COM58', reconnecting: waiting }));
  assert.equal(store.getState().serialReconnecting, null, 'a connected session is never shown as reconnecting');
  assert.equal(store.getState().serialSessionId, 2);

  apply(snapshot({ session_id: 2, reconnecting: { port_name: 'COM58', attempt: '1' } }));
  assert.equal(store.getState().serialReconnecting, null);
  apply(snapshot({ session_id: 2 }));
  assert.equal(store.getState().serialReconnecting, null, 'older backends omit the field');
  assert.equal(reconnectState(undefined), null);
  assert.equal(reconnectState({ port_name: 'COM7', attempt: 1.5, deadline_ms: 1 }), null);
});

test('automatic reconnection is on by default, persisted, and kept when other settings are restored', () => {
  assert.equal(store.getState().autoReconnect, true);
  const { partialize, merge } = store.persist.getOptions();
  store.getState().setAutoReconnect(false);
  const saved = partialize(store.getState());
  assert.equal(saved.autoReconnect, false);
  assert.equal(merge(saved, { ...store.getState(), autoReconnect: true }).autoReconnect, false);
  assert.equal(merge({ theme: 'light' }, { ...store.getState(), autoReconnect: true }).autoReconnect, true);
  assert.equal(merge({ autoReconnect: 'yes' }, { ...store.getState(), autoReconnect: true }).autoReconnect, true);
  store.getState().setAutoReconnect(true);
});

test('status bar and activity indicator show the wait, not a plain error', () => {
  const params = { baud: 115200, data: 8, stop: 1, parity: 'None', flow: 'None' };
  assert.deepEqual(describeSerial({ connected: false, activePort: null, params, error: 'Acesso negado', reconnecting: waiting }),
    { tone: 'busy', label: 'status_reconnecting', detail: 'COM58 · #2' });
  assert.equal(describeSerial({ connected: false, activePort: null, params, error: null, reconnecting: { ...waiting, attempt: 0 } }).detail, 'COM58');
  assert.equal(describeSerial({ connected: false, activePort: null, params, error: 'Acesso negado' }).tone, 'error');
  assert.equal(describeSerial({ connected: true, activePort: 'COM58', params, error: null, reconnecting: waiting }).tone, 'ok');
  assert.deepEqual(serialIndicator({ connected: false, activePort: null, recording: false, error: 'x', reconnecting: waiting }),
    { tone: 'busy', label: 'indicator_reconnecting', detail: 'COM58' });
  assert.equal(serialIndicator({ connected: false, activePort: null, recording: false, error: 'x' }).tone, 'error');
});
