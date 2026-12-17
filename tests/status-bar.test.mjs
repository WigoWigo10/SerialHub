import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.status-bar-test-'));
after(() => rm(directory, { recursive: true, force: true }));
const input = await readFile(new URL('../src/lib/statusBar.ts', import.meta.url), 'utf8');
await writeFile(join(directory, 'statusBar.mjs'), ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
const { serialFrame, describeSerial, describeMqtt } = await import(pathToFileURL(join(directory, 'statusBar.mjs')).href);

const params = { baud: 115200, data: 8, stop: 1, parity: 'None', flow: 'None' };
const snapshot = (status, error = null) => ({ revision: 1, session_id: 1, status, error });

test('serial frame uses the usual baud + data/parity/stop notation', () => {
  assert.equal(serialFrame(params), '115200 8N1');
  assert.equal(serialFrame({ baud: 74880, data: 7, stop: 2, parity: 'Even', flow: 'Hardware' }), '74880 7E2 RTS/CTS');
  assert.equal(serialFrame({ ...params, parity: 'Odd', data: 5 }), '115200 5O1');
});

test('serial status shows port and parameters, the backend error, or ready', () => {
  assert.deepEqual(describeSerial({ connected: true, activePort: 'COM7', params, error: null }),
    { tone: 'ok', label: 'status_connected', detail: 'COM7 · 115200 8N1' });
  assert.deepEqual(describeSerial({ connected: false, activePort: null, params, error: 'Dispositivo removido' }),
    { tone: 'error', label: 'status_serial_error', detail: 'Dispositivo removido' });
  assert.deepEqual(describeSerial({ connected: false, activePort: null, params, error: null }),
    { tone: 'idle', label: 'status_ready', detail: null });
});

test('mqtt status is shown only when there is a session or an error', () => {
  assert.equal(describeMqtt(snapshot('idle')), null);
  assert.equal(describeMqtt(snapshot('cancelled')), null);
  assert.equal(describeMqtt(snapshot('disconnected')), null);
  assert.equal(describeMqtt(snapshot('connected')).tone, 'ok');
  assert.equal(describeMqtt(snapshot('connecting')).tone, 'busy');
  assert.equal(describeMqtt(snapshot('stopping')).tone, 'busy');
  assert.deepEqual(describeMqtt(snapshot('failed', 'TLS: certificado inválido')),
    { tone: 'error', label: 'status_mqtt_failed', detail: 'TLS: certificado inválido' });
  assert.deepEqual(describeMqtt(snapshot('timed_out', 'sem CONNACK')),
    { tone: 'error', label: 'status_mqtt_timed_out', detail: 'sem CONNACK' });
  assert.equal(describeMqtt(snapshot('disconnected', 'conexão perdida')).tone, 'error');
});
