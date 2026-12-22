import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.serial-triggers-'));
after(() => rm(directory, { recursive: true, force: true }));
const rewrite = code => code
  .replace(/(["'])\.\/(terminalSearch|serialActions|serialMacros|checksum)\1/g, '"./$2.mjs"')
  .replace(/(["'])\.\.\/stores\/settingsStore\1/g, '"./settingsStore.mjs"')
  .replace(/(["'])\.\.\/lib\/themeTransition\1/g, '"./themeTransition.mjs"')
  .replace(/(["'])@tauri-apps\/api\/core\1/g, '"./tauriCore.mjs"');
for (const [source, name] of [
  ['src/lib/serialLines.ts', 'serialLines.mjs'],
  ['src/lib/terminalSearch.ts', 'terminalSearch.mjs'],
  ['src/lib/serialTriggers.ts', 'serialTriggers.mjs'],
  ['src/lib/serialActions.ts', 'serialActions.mjs'],
  ['src/lib/serialMacros.ts', 'serialMacros.mjs'],
  ['src/lib/macroSend.ts', 'macroSend.mjs'],
  ['src/lib/checksum.ts', 'checksum.mjs'],
  ['src/stores/settingsStore.ts', 'settingsStore.mjs'],
  ['src/lib/themeTransition.ts', 'themeTransition.mjs'],
]) {
  const input = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
  await writeFile(join(directory, name), rewrite(ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText));
}
await writeFile(join(directory, 'tauriCore.mjs'), 'export const calls = []; export async function invoke(cmd, args) { calls.push([cmd, args]); return args.content.length ?? 0; }');
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const load = name => import(pathToFileURL(join(directory, name)).href);
const { SerialLineSplitter } = await load('serialLines.mjs');
const triggers = await load('serialTriggers.mjs');
const { useSettingsStore: store } = await load('settingsStore.mjs');
const { sendPayload } = await load('macroSend.mjs');
const { calls } = await load('tauriCore.mjs');
const { TriggerEngine, newTriggerRule, validateTriggerRule, sanitizeTriggerRules, TRIGGER_LIMIT, TRIGGER_LINE_MAX } = triggers;
const bytes = text => new TextEncoder().encode(text);

test('lines are complete only at CR, LF or CRLF, across reads, and overlong lines are skipped', () => {
  const lines = [];
  const splitter = new SerialLineSplitter(line => lines.push(line), 16);
  splitter.receive(bytes('E (1) wi'));
  assert.deepEqual(lines, [], 'a read is not a line');
  splitter.receive(bytes('fi\r'));
  splitter.receive(bytes('\nW (2)\rI'));
  splitter.receive(new Uint8Array([0xc3]));
  splitter.receive(new Uint8Array([0xa7, 10]));
  splitter.receive(bytes('0123456789abcdefXYZ\nok\n'));
  assert.deepEqual(lines, ['E (1) wifi', 'W (2)', 'Iç', 'ok']);
  assert.equal(splitter.overlong, 1);
  splitter.receive(bytes('partial'));
  splitter.reset();
  splitter.receive(bytes('new\n'));
  assert.deepEqual(lines.at(-1), 'new', 'a reset drops the incomplete line');
});

test('rules need a valid pattern, an action and sane limits; saved data is sanitized', () => {
  assert.equal(validateTriggerRule(newTriggerRule({ pattern: 'Guru' })), null);
  assert.equal(validateTriggerRule(newTriggerRule({ pattern: ' ' })), 'empty');
  assert.equal(validateTriggerRule(newTriggerRule({ pattern: '([', regex: true })), 'invalid_regex');
  assert.equal(validateTriggerRule(newTriggerRule({ pattern: '.*', regex: true })), 'empty_match');
  assert.equal(validateTriggerRule(newTriggerRule({ pattern: 'x', notify: false })), 'no_action');
  assert.equal(validateTriggerRule(newTriggerRule({ pattern: 'x', notify: false, macroId: 'm1' })), null);
  assert.equal(validateTriggerRule(newTriggerRule({ pattern: 'x', cooldownMs: 500 })), 'cooldown');
  assert.equal(validateTriggerRule(newTriggerRule({ pattern: 'x', maxPerSession: 0 })), 'max');
  const good = newTriggerRule({ pattern: 'a' });
  const result = sanitizeTriggerRules([good, { ...good }, null, { ...good, id: 'b', sound: 'yes' }, { ...good, id: 'c', macroId: 3 },
    { ...good, id: 'd', pattern: '([', regex: true }, { ...good, id: 'e', extra: 1 }]);
  assert.deepEqual(result.map(rule => rule.id), [good.id, 'd', 'e']);
  assert.equal('extra' in result[2], false);
  assert.equal(sanitizeTriggerRules(Array.from({ length: 15 }, (_, i) => ({ ...good, id: `r${i}` }))).length, TRIGGER_LIMIT);
});

test('each rule fires on its own, within its interval and per-connection limit, and resets per session', () => {
  const engine = new TriggerEngine();
  const panic = newTriggerRule({ pattern: 'Guru Meditation', cooldownMs: 5000, maxPerSession: 2 });
  const error = newTriggerRule({ pattern: '^E \\(', regex: true, caseSensitive: true, cooldownMs: 1000 });
  engine.setRules([panic, error, newTriggerRule({ pattern: 'E', enabled: false }), newTriggerRule({ pattern: '([', regex: true })]);
  const fired = (line, at) => engine.evaluate(line, at).map(item => item.rule.id);
  assert.deepEqual(fired('E (1) Guru Meditation Error', 0), [panic.id, error.id]);
  assert.deepEqual(fired('Guru Meditation', 4999), [], 'inside the interval');
  assert.deepEqual(fired('Guru Meditation', 5000), [panic.id]);
  assert.deepEqual(fired('Guru Meditation', 20000), [], 'limit per connection');
  assert.deepEqual(fired('e (2) lower case', 30000), []);
  assert.deepEqual(fired('   ', 40000), []);
  engine.reset();
  assert.deepEqual(fired('Guru Meditation', 40001), [panic.id], 'a new session starts over');
  const long = engine.evaluate(`E (3) ${'x'.repeat(500)}`, 50000)[0].fire;
  assert.equal(long.line.length, TRIGGER_LINE_MAX);
});

test('the master switch is remembered, the log is bounded and the session count resets', () => {
  const { partialize, merge } = store.persist.getOptions();
  assert.equal(store.getState().triggersEnabled, true);
  store.getState().setTriggersEnabled(false);
  const saved = partialize(store.getState());
  assert.equal(saved.triggersEnabled, false);
  assert.equal(merge(saved, { ...store.getState(), triggersEnabled: true }).triggersEnabled, false);
  assert.equal(merge({ triggersEnabled: 1 }, { ...store.getState(), triggersEnabled: true }).triggersEnabled, true);
  assert.equal('triggerLog' in saved, false, 'fired lines are not persisted');
  for (let i = 0; i < 5; i++) store.getState().recordTriggerFire({ ruleId: 'r', pattern: 'p', line: `l${i}`, at: i }, 3);
  assert.deepEqual(store.getState().triggerLog.map(fire => fire.line), ['l4', 'l3', 'l2']);
  assert.equal(store.getState().triggerSessionFires, 5);
  store.getState().resetTriggerSession();
  assert.equal(store.getState().triggerSessionFires, 0);
});

test('a trigger macro is sent bound to the session where the trigger fired', async () => {
  store.setState({ serialSessionId: 9 });
  await sendPayload({ kind: 'text', content: 'reboot\r\n' }, 4);
  await sendPayload({ kind: 'bytes', bytes: new Uint8Array([1, 2]) });
  assert.deepEqual(calls.map(([cmd, args]) => [cmd, args.expectedSessionId]), [['write_serial', 4], ['write_serial_bytes', 9]]);
});
