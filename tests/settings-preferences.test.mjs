import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.settings-preferences-'));
after(() => rm(directory, { recursive: true, force: true }));
for (const [source, name] of [
  ['src/stores/settingsStore.ts', 'settingsStore.mjs'],
  ['src/lib/theme.ts', 'theme.mjs'],
  ['src/lib/themeTransition.ts', 'themeTransition.mjs'],
]) {
  const input = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(input, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText
    .replace('../stores/settingsStore', './settingsStore.mjs')
    .replace('../lib/themeTransition', './themeTransition.mjs')
    .replace('"./themeTransition"', '"./themeTransition.mjs"');
  await writeFile(join(directory, name), code);
}
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { useSettingsStore: store, migrateSettings, DISPLAY_DEFAULTS } =
  await import(pathToFileURL(join(directory, 'settingsStore.mjs')).href);
const { startThemeSync } = await import(pathToFileURL(join(directory, 'theme.mjs')).href);

function environment(systemDark) {
  const classes = new Set();
  const listeners = new Set();
  const scheme = {
    matches: systemDark,
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  globalThis.window = {
    // Movimento reduzido: a troca de tema é aplicada de forma síncrona.
    matchMedia: query => query.includes('prefers-color-scheme') ? scheme : { matches: true },
  };
  globalThis.document = {
    documentElement: {
      classList: {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
      },
      style: { setProperty: () => {} },
      offsetWidth: 100,
    },
  };
  return {
    classes, listeners,
    setSystem(dark) { scheme.matches = dark; listeners.forEach(listener => listener()); },
  };
}

test('version 0 settings keep the chosen theme as the explicit preference', () => {
  assert.deepEqual(migrateSettings({ theme: 'light', language: 'es', viewMode: 'HEX' }, 0),
    { theme: 'light', language: 'es', viewMode: 'HEX', themePreference: 'light' });
  assert.equal(migrateSettings({ theme: 'dark' }, 0).themePreference, 'dark');
  assert.equal(migrateSettings({}, 0).themePreference, 'dark');
  assert.equal(migrateSettings({ theme: 'light', themePreference: 'system' }, 0).themePreference, 'system');
  assert.deepEqual(migrateSettings({ theme: 'light', themePreference: 'dark' }, 1), { theme: 'light', themePreference: 'dark' });
  assert.deepEqual(migrateSettings(null, 0), { themePreference: 'dark' });
});

test('system preference is resolved at startup without a transition and follows later changes', () => {
  const env = environment(false);
  store.setState({ theme: 'dark', themePreference: 'system' });
  const stop = startThemeSync();
  try {
    assert.equal(store.getState().theme, 'light');
    assert.equal(env.classes.has('light'), true);
    assert.equal(env.classes.has('theme-changing'), false);
    env.setSystem(true);
    assert.equal(store.getState().theme, 'dark');
    assert.equal(env.classes.has('dark'), true);
  } finally {
    stop();
  }
  assert.equal(env.listeners.size, 0, 'stopping removes the system listener');
});

test('an explicit theme ignores system changes', () => {
  const env = environment(true);
  store.setState({ theme: 'dark', themePreference: 'system' });
  const stop = startThemeSync();
  try {
    store.getState().setThemePreference('light', true);
    assert.equal(store.getState().theme, 'light');
    env.setSystem(false);
    env.setSystem(true);
    assert.equal(store.getState().theme, 'light');
    store.getState().setTheme('dark');
    assert.equal(store.getState().themePreference, 'dark');
    store.getState().setThemePreference('system', false);
    assert.equal(store.getState().theme, 'light');
  } finally {
    stop();
  }
});

test('restoring display defaults keeps theme and language', () => {
  environment(true);
  store.setState({ themePreference: 'light', theme: 'light', language: 'es', viewMode: 'HEX', localEcho: true, showTimestamp: true, dashboardRefreshRate: 60, lineEnding: 'LF', sendFormat: 'HEX', terminalFontSize: 22 });
  store.getState().resetDisplayPreferences();
  const state = store.getState();
  assert.deepEqual({ viewMode: state.viewMode, localEcho: state.localEcho, showTimestamp: state.showTimestamp, dashboardRefreshRate: state.dashboardRefreshRate,
    lineEnding: state.lineEnding, sendFormat: state.sendFormat, terminalFontSize: state.terminalFontSize }, DISPLAY_DEFAULTS);
  assert.deepEqual(DISPLAY_DEFAULTS, { viewMode: 'ASCII', localEcho: false, showTimestamp: false, dashboardRefreshRate: 'auto', lineEnding: 'CRLF', sendFormat: 'TXT', terminalFontSize: 14 });
  assert.equal(state.themePreference, 'light');
  assert.equal(state.language, 'es');
});

test('terminal font size is clamped and monitor send preferences are persisted', () => {
  environment(true);
  store.getState().setTerminalFontSize(99);
  assert.equal(store.getState().terminalFontSize, 32);
  store.getState().setTerminalFontSize(2);
  assert.equal(store.getState().terminalFontSize, 8);
  store.getState().setTerminalFontSize(Number.NaN);
  assert.equal(store.getState().terminalFontSize, 14);
  store.getState().setLineEnding('NONE');
  store.getState().setSendFormat('HEX');
  const persisted = store.persist.getOptions().partialize(store.getState());
  assert.equal(persisted.lineEnding, 'NONE');
  assert.equal(persisted.sendFormat, 'HEX');
  assert.equal(persisted.terminalFontSize, 14);
});

test('last screen is persisted except Settings and restored only from known values', async () => {
  environment(true);
  store.getState().setActivityMode('MQTT');
  assert.equal(store.persist.getOptions().partialize(store.getState()).activityMode, 'MQTT');
  store.getState().setActivityMode('SETTINGS');
  assert.equal(store.persist.getOptions().partialize(store.getState()).activityMode, 'SERIAL');
  const merge = store.persist.getOptions().merge;
  assert.equal(merge({ activityMode: 'SPY' }, store.getState()).activityMode, 'SPY');
  assert.equal(merge({ activityMode: 'monitor' }, store.getState()).activityMode, 'SERIAL');
  assert.equal(merge({ activityMode: { evil: true } }, store.getState()).activityMode, 'SERIAL');
  assert.equal(merge(undefined, store.getState()).activityMode, 'SERIAL');
  assert.equal(merge({ language: 'es' }, store.getState()).language, 'es', 'other persisted fields are preserved');
  store.getState().setActivityMode('SERIAL');
});
