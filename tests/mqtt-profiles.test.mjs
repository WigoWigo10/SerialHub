import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.mqtt-profiles-'));
after(() => rm(directory, { recursive: true, force: true }));
const transpile = async (source, output, replacements = []) => {
  const input = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
  let code = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  for (const [from, to] of replacements) code = code.replace(from, to);
  await writeFile(join(directory, output), code);
};
await transpile('src/lib/mqttProfiles.ts', 'mqttProfiles.mjs');
await transpile('src/lib/mqttTransport.ts', 'mqttTransport.mjs');
await transpile('src/stores/mqttStore.ts', 'mqttStore.mjs', [['../lib/mqttTransport', './mqttTransport.mjs']]);
const { normalizeProfileName, profileNameTaken, restorableTopics, topicsToRestore, topicsForProfile } =
  await import(pathToFileURL(join(directory, 'mqttProfiles.mjs')).href);

const values = new Map();
globalThis.localStorage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value),
  removeItem: key => values.delete(key),
};
const { useMqttStore } = await import(pathToFileURL(join(directory, 'mqttStore.mjs')).href);

const profiles = [{ id: 'a', name: 'Lab' }, { id: 'b', name: ' Bancada  Norte ' }];

test('profile names are compared without case or surrounding whitespace', () => {
  assert.equal(normalizeProfileName('  Bancada   Norte '), 'Bancada Norte');
  assert.equal(profileNameTaken(profiles, 'lab'), true);
  assert.equal(profileNameTaken(profiles, 'bancada norte'), true);
  assert.equal(profileNameTaken(profiles, 'Lab 2'), false);
});

test('renaming a profile to its own name is not a duplicate', () => {
  assert.equal(profileNameTaken(profiles, 'LAB', 'a'), false);
  assert.equal(profileNameTaken(profiles, 'Lab', 'b'), true);
});

test('literal names such as __proto__ are ordinary names', () => {
  const list = [{ id: 'x', name: '__proto__' }];
  assert.equal(profileNameTaken(list, '__proto__'), true);
  assert.equal(profileNameTaken(list, 'constructor'), false);
});

test('restorable topics keep order, drop invalid entries and respect limits', () => {
  const fits = topic => topic.length <= 10;
  assert.deepEqual(restorableTopics(['a/#', 'a/#', '', 7, null, 'muito/longo/demais', 'b/+/c', 'a//b'], 10, fits), ['a/#', 'b/+/c', 'a//b']);
  assert.deepEqual(restorableTopics(['x', 'y', 'z'], 2, () => true), ['x', 'y']);
  assert.deepEqual(restorableTopics(undefined, 5, () => true), []);
  assert.deepEqual(restorableTopics('a/#', 5, () => true), []);
});

test('restore skips topics the session already subscribed', () => {
  assert.deepEqual(topicsToRestore(['a', 'b', 'c'], ['b']), ['a', 'c']);
  assert.deepEqual(topicsToRestore([], ['b']), []);
});

test('saving keeps active subscriptions when connected and pending topics otherwise', () => {
  assert.deepEqual(topicsForProfile(true, ['live'], ['pending']), ['live']);
  assert.deepEqual(topicsForProfile(true, [], ['pending']), []);
  assert.deepEqual(topicsForProfile(false, [], ['pending']), ['pending']);
});

test('addProfile returns the stored id and updateProfile keeps other fields without password', () => {
  const store = useMqttStore.getState();
  const id = store.addProfile({ name: 'Lab', broker: 'localhost', port: 1883, clientId: 'c', transport: 'tcp', transportNeedsReview: false, savedTopics: ['a/#'], password: 'ficticia' });
  assert.equal(typeof id, 'string');
  useMqttStore.getState().updateProfile(id, { name: 'Lab 2', password: 'ficticia' });
  const saved = useMqttStore.getState().profiles.find(profile => profile.id === id);
  assert.equal(saved.name, 'Lab 2');
  assert.deepEqual(saved.savedTopics, ['a/#']);
  assert.equal('password' in saved, false);
  assert.doesNotMatch(values.get('serialhub-mqtt-profiles'), /ficticia/);
});
