import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.power-status-'));
after(() => rm(directory, { recursive: true, force: true }));
const input = await readFile(new URL('../src/lib/powerStatus.ts', import.meta.url), 'utf8');
await writeFile(join(directory, 'powerStatus.mjs'),
  ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText);
const { describePower, formatRemaining } = await import(pathToFileURL(join(directory, 'powerStatus.mjs')).href);

const battery = (overrides) => ({
  ac_online: null, battery_present: true, charging: null, percent: 62, remaining_seconds: null, battery_saver: null, ...overrides,
});

test('waiting for the first reading is not reported as unavailable', () => {
  const view = describePower(undefined, true);
  assert.equal(view.waiting, true);
  assert.equal(view.state, 'dash_waiting_stats');
  assert.equal(describePower(undefined, false).state, 'dash_power_unavailable');
  assert.equal(describePower(null, false).state, 'dash_power_unavailable');
});

test('battery states cover every combination the backend can report', () => {
  assert.equal(describePower(battery({ charging: true, ac_online: true }), false).state, 'dash_charging');
  assert.equal(describePower(battery({ charging: false, ac_online: false }), false).state, 'dash_discharging');
  assert.equal(describePower(battery({ charging: false, ac_online: true, percent: 100 }), false).state, 'dash_battery_full');
  assert.equal(describePower(battery({ charging: false, ac_online: true }), false).state, 'dash_battery_paused');
  // Bateria presente sem saber a fonte nem a carga: estado neutro, não "indisponível".
  assert.equal(describePower(battery({}), false).state, 'dash_charge_unknown');
  assert.equal(describePower(battery({ charging: false }), false).state, 'dash_charge_unknown');
  const desktop = describePower({ ...battery({ ac_online: true }), battery_present: false, percent: null }, false);
  assert.deepEqual([desktop.state, desktop.source, desktop.hasBattery, desktop.level], ['dash_no_battery', 'dash_ac_power', false, null]);
});

test('power source only claims battery when a battery exists and AC is off', () => {
  assert.equal(describePower(battery({ ac_online: false }), false).source, 'dash_battery');
  assert.equal(describePower({ ...battery({ ac_online: false }), battery_present: false }, false).source, 'dash_power_unavailable');
  assert.equal(describePower(battery({}), false).source, 'dash_power_unavailable');
});

test('low battery is flagged only while not charging', () => {
  assert.equal(describePower(battery({ percent: 19, ac_online: false, charging: false }), false).low, true);
  assert.equal(describePower(battery({ percent: 20, ac_online: false, charging: false }), false).low, false);
  assert.equal(describePower(battery({ percent: 5, ac_online: true, charging: true }), false).low, false);
  assert.equal(describePower(battery({ percent: 35 }), false).level, 'medium');
  assert.equal(describePower(battery({ percent: 50 }), false).level, 'ok');
});

test('remaining time is short and uses the translated text below one minute', () => {
  assert.equal(formatRemaining(59, 'menos de 1 min'), 'menos de 1 min');
  assert.equal(formatRemaining(60, 'x'), '1 min');
  assert.equal(formatRemaining(3900, 'x'), '1 h 5 min');
  assert.equal(formatRemaining(-1, 'x'), '—');
  assert.equal(formatRemaining(Number.NaN, 'x'), '—');
});
