import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.activity-bar-test-'));
after(() => rm(directory, { recursive: true, force: true }));
const input = await readFile(new URL('../src/lib/activityIndicators.ts', import.meta.url), 'utf8');
await writeFile(join(directory, 'activityIndicators.mjs'), ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
const m = await import(pathToFileURL(join(directory, 'activityIndicators.mjs')).href);

const key = (k, extra = {}) => ({ key: k, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, ...extra });

test('Ctrl+1..6 maps to screens in bar order; other combinations are ignored', () => {
  assert.deepEqual(['1', '2', '3', '4', '5', '6'].map(k => m.shortcutActivity(key(k))), ['SERIAL', 'MQTT', 'BLUETOOTH', 'SPY', 'DASHBOARD', 'SETTINGS']);
  assert.equal(m.shortcutActivity(key('7')), null);
  assert.equal(m.shortcutActivity(key('0')), null);
  assert.equal(m.shortcutActivity(key('1', { ctrlKey: false, altKey: true })), null, 'Alt+1 belongs to macros');
  assert.equal(m.shortcutActivity(key('1', { shiftKey: true })), null);
  assert.equal(m.shortcutActivity(key('a')), null);
});

test('only Serial, Bluetooth LE and Spy toggle their side panel', () => {
  assert.deepEqual([...m.MODES_WITH_SIDEBAR], ['SERIAL', 'BLUETOOTH', 'SPY']);
});

test('restored screen never starts in Settings nor in unknown values', () => {
  assert.equal(m.restorableActivity('MQTT'), 'MQTT');
  assert.equal(m.restorableActivity('SETTINGS'), 'SERIAL');
  assert.equal(m.restorableActivity('monitor'), 'SERIAL');
  assert.equal(m.restorableActivity('__proto__'), 'SERIAL');
  assert.equal(m.restorableActivity(42), 'SERIAL');
});

test('serial indicator: connected, recording, error or nothing', () => {
  assert.deepEqual(m.serialIndicator({ connected: true, activePort: 'COM7', recording: false, error: null }), { tone: 'ok', label: 'indicator_connected', detail: 'COM7' });
  assert.equal(m.serialIndicator({ connected: true, activePort: 'COM7', recording: true, error: null }).tone, 'recording');
  assert.deepEqual(m.serialIndicator({ connected: false, activePort: null, recording: false, error: 'removido' }), { tone: 'error', label: 'indicator_error', detail: 'removido' });
  assert.equal(m.serialIndicator({ connected: false, activePort: null, recording: false, error: null }), null);
});

test('mqtt, bluetooth and bridge indicators', () => {
  const snap = (status, error = null) => ({ revision: 1, session_id: 1, status, error });
  assert.equal(m.mqttIndicator(snap('connected')).tone, 'ok');
  assert.equal(m.mqttIndicator(snap('connecting')).tone, 'busy');
  assert.equal(m.mqttIndicator(snap('failed', 'TLS')).detail, 'TLS');
  assert.equal(m.mqttIndicator(snap('idle')), null);
  assert.deepEqual(m.bluetoothIndicator({ device: 'Sensor', error: null }), { tone: 'ok', label: 'indicator_connected', detail: 'Sensor' });
  assert.equal(m.bluetoothIndicator({ device: null, error: 'adaptador desligado' }).tone, 'error');
  assert.equal(m.bluetoothIndicator({ device: null, error: null }), null);
  assert.equal(m.bridgeIndicator({ running: false, ports: null, fault: null, recording: false }), null);
  assert.deepEqual(m.bridgeIndicator({ running: true, ports: 'COM5 ⇄ COM6', fault: null, recording: false }), { tone: 'ok', label: 'indicator_running', detail: 'COM5 ⇄ COM6' });
  assert.equal(m.bridgeIndicator({ running: true, ports: 'COM5 ⇄ COM6', fault: null, recording: true }).tone, 'recording');
  assert.equal(m.bridgeIndicator({ running: false, ports: null, fault: 'A: read', recording: false }).tone, 'error');
});
