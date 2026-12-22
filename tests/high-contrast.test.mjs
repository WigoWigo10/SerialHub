import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import colors from 'tailwindcss/colors.js';
import {
  ACCENT_FAMILIES, contrastRatio, contrastVariables, hexToTriplet, triplet,
} from '../src/styles/contrastPalette.js';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.high-contrast-test-'));
after(() => rm(directory, { recursive: true, force: true }));
for (const [source, name] of [
  ['src/stores/settingsStore.ts', 'settingsStore.mjs'],
  ['src/lib/theme.ts', 'theme.mjs'],
  ['src/lib/themeTransition.ts', 'themeTransition.mjs'],
]) {
  const input = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
    .replace('../stores/settingsStore', './settingsStore.mjs')
    .replace('../lib/themeTransition', './themeTransition.mjs')
    .replace('"./themeTransition"', '"./themeTransition.mjs"');
  await writeFile(join(directory, name), code);
}
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { useSettingsStore: store, effectiveHighContrast } = await import(pathToFileURL(join(directory, 'settingsStore.mjs')).href);
const { startThemeSync } = await import(pathToFileURL(join(directory, 'theme.mjs')).href);

const WHITE = '255 255 255';
const BLACK = '0 0 0';
const slate = (shade, mode) => triplet('slate', shade, mode);

test('normal theme keeps the stock Tailwind colors', () => {
  const rules = contrastVariables();
  const root = rules[':root'];
  assert.equal(root['--c-slate-500'], hexToTriplet(colors.slate[500]));
  assert.equal(root['--c-emerald-600'], hexToTriplet(colors.emerald[600]));
  for (const selector of ['.contrast-more:not(.dark)', '.contrast-more.dark']) {
    for (const [name, value] of Object.entries(rules[selector])) {
      assert.notEqual(value, root[name], `${selector} only lists real overrides`);
    }
  }
});

test('light high contrast: text ≥ 7:1 and borders ≥ 3:1 on white and light surfaces', () => {
  for (const shade of ['500', '600', '700', '800', '900']) {
    assert.ok(contrastRatio(slate(shade, 'light'), WHITE) >= 7, `slate-${shade} text on white`);
    assert.ok(contrastRatio(slate(shade, 'light'), slate('100', 'light')) >= 7, `slate-${shade} text on slate-100`);
  }
  for (const shade of ['200', '300']) assert.ok(contrastRatio(slate(shade, 'light'), WHITE) >= 3, `slate-${shade} border`);
  assert.ok(contrastRatio(slate('900', 'light'), slate('200', 'light')) >= 4.5, 'text over slate-200 surfaces');
});

test('dark high contrast: text ≥ 7:1 and borders ≥ 3:1 on black and dark surfaces', () => {
  for (const shade of ['100', '200', '300', '400', '500']) {
    assert.ok(contrastRatio(slate(shade, 'dark'), slate('950', 'dark')) >= 7, `slate-${shade} text on slate-950`);
    assert.ok(contrastRatio(slate(shade, 'dark'), slate('900', 'dark')) >= 7, `slate-${shade} text on slate-900`);
  }
  for (const shade of ['700', '800']) assert.ok(contrastRatio(slate(shade, 'dark'), BLACK) >= 3, `slate-${shade} border`);
  assert.ok(contrastRatio(WHITE, slate('800', 'dark')) >= 4.5, 'white text on slate-800 surfaces');
});

test('status colors gain contrast in both modes', () => {
  for (const family of ACCENT_FAMILIES) {
    for (const shade of ['500', '600', '700']) {
      const ratio = contrastRatio(triplet(family, shade, 'light'), WHITE);
      assert.ok(ratio >= 4.5, `${family}-${shade} on white: ${ratio.toFixed(2)}`);
      assert.ok(ratio >= contrastRatio(hexToTriplet(colors[family][shade]), WHITE));
    }
    for (const shade of ['400', '500']) {
      const ratio = contrastRatio(triplet(family, shade, 'dark'), BLACK);
      assert.ok(ratio >= 7, `${family}-${shade} on black: ${ratio.toFixed(2)}`);
    }
    // Botões de fundo 600 com texto branco continuam legíveis no escuro.
    assert.equal(triplet(family, '600', 'dark'), hexToTriplet(colors[family][600]));
  }
});

function environment({ contrastMore }) {
  const classes = new Set();
  const listeners = new Set();
  const contrast = {
    matches: contrastMore,
    addEventListener: (_t, l) => listeners.add(l),
    removeEventListener: (_t, l) => listeners.delete(l),
  };
  globalThis.window = {
    // Movimento reduzido ativo: trocas de tema síncronas.
    matchMedia: query => query.includes('prefers-contrast') ? contrast : { matches: true },
  };
  globalThis.document = {
    documentElement: {
      classList: {
        add: (...n) => n.forEach(x => classes.add(x)),
        remove: (...n) => n.forEach(x => classes.delete(x)),
        toggle: (n, on) => on ? classes.add(n) : classes.delete(n),
      },
      style: { setProperty: () => {} },
      offsetWidth: 100,
    },
  };
  return { classes, listeners, setSystem(on) { contrast.matches = on; listeners.forEach(l => l()); } };
}

test('without an explicit choice the class follows prefers-contrast of the system', () => {
  const env = environment({ contrastMore: false });
  store.setState({ theme: 'dark', themePreference: 'dark', highContrast: null });
  const stop = startThemeSync();
  try {
    assert.equal(env.classes.has('contrast-more'), false);
    env.setSystem(true);
    assert.equal(env.classes.has('contrast-more'), true);
    assert.equal(env.classes.has('dark'), true, 'dark/light stays independent');
  } finally { stop(); }
  assert.equal(env.listeners.size, 0, 'stopping removes the contrast listener');
});

test('an explicit switch overrides the system and can return to following it', () => {
  const env = environment({ contrastMore: true });
  store.setState({ highContrast: null });
  const stop = startThemeSync();
  try {
    assert.equal(env.classes.has('contrast-more'), true);
    store.getState().setHighContrast(false);
    assert.equal(env.classes.has('contrast-more'), false);
    env.setSystem(false); env.setSystem(true);
    assert.equal(env.classes.has('contrast-more'), false, 'explicit off ignores the system');
    store.getState().setHighContrast(null);
    assert.equal(env.classes.has('contrast-more'), true);
  } finally { stop(); }
});

test('persisted choice is validated and the system value is never stored', () => {
  const { partialize, merge } = store.persist.getOptions();
  store.setState({ highContrast: true, systemPrefersContrast: true });
  const saved = partialize(store.getState());
  assert.equal(saved.highContrast, true);
  assert.equal('systemPrefersContrast' in saved, false);
  const current = store.getState();
  assert.equal(merge({ highContrast: false }, current).highContrast, false);
  assert.equal(merge({ highContrast: 'yes' }, current).highContrast, null);
  assert.equal(merge({}, current).highContrast, null, 'older settings follow the system');
  assert.equal(merge({ systemPrefersContrast: false }, { ...current, systemPrefersContrast: true }).systemPrefersContrast, true);
  assert.equal(effectiveHighContrast({ highContrast: null, systemPrefersContrast: true }), true);
  assert.equal(effectiveHighContrast({ highContrast: false, systemPrefersContrast: true }), false);
});
