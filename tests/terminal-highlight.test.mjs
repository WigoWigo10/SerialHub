import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.terminal-highlight-'));
after(() => rm(directory, { recursive: true, force: true }));
for (const [source, name] of [
  ['src/lib/terminalSearch.ts', 'terminalSearch.mjs'],
  ['src/lib/terminalHighlight.ts', 'terminalHighlight.mjs'],
  ['src/components/layout/terminalHighlighter.ts', 'terminalHighlighter.mjs'],
  ['src/stores/settingsStore.ts', 'settingsStore.mjs'],
  ['src/lib/themeTransition.ts', 'themeTransition.mjs'],
]) {
  const input = await readFile(new URL(`../${source}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
    .replace(/"(?:\.\.\/\.\.\/lib\/|\.\/)(terminalSearch|terminalHighlight)"/g, '"./$1.mjs"')
    .replace('../lib/themeTransition', './themeTransition.mjs');
  await writeFile(join(directory, name), code);
}
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const load = name => import(pathToFileURL(join(directory, name)).href);
const highlight = await load('terminalHighlight.mjs');
const { TerminalHighlighter } = await load('terminalHighlighter.mjs');
const { useSettingsStore: store } = await load('settingsStore.mjs');
const {
  validateHighlightRule, sanitizeHighlightRules, compileHighlightRules, highlightFor, highlightRanges,
  newHighlightRule, espIdfPreset, genericPreset, HIGHLIGHT_RULE_LIMIT, HIGHLIGHT_PATTERN_MAX, HIGHLIGHT_COLORS, HIGHLIGHT_PALETTES,
} = highlight;

const rule = extra => newHighlightRule({ pattern: 'x', regex: false, caseSensitive: false, color: 'red', enabled: true, ...extra });

test('validation reports empty, too long, invalid and empty-matching patterns', () => {
  assert.equal(validateHighlightRule(rule({ pattern: '  ' })), 'empty');
  assert.equal(validateHighlightRule(rule({ pattern: 'a'.repeat(HIGHLIGHT_PATTERN_MAX + 1) })), 'too_long');
  assert.equal(validateHighlightRule(rule({ pattern: '([', regex: true })), 'invalid_regex');
  assert.equal(validateHighlightRule(rule({ pattern: 'a*', regex: true })), 'empty_match');
  // Regex characters are literal outside regex mode.
  assert.equal(validateHighlightRule(rule({ pattern: '([' })), null);
});

test('sanitize drops malformed, duplicate and excess entries but keeps fixable invalid regexes', () => {
  const good = rule({ id: 'a' });
  const broken = { ...rule({ pattern: '([', regex: true }), id: 'b' };
  const result = sanitizeHighlightRules([
    good, { ...good }, broken, null, 'x', { ...good, id: 'c', color: 'pink' }, { ...good, id: 'd', enabled: 'yes' },
    { ...good, id: 'e', pattern: 'a'.repeat(HIGHLIGHT_PATTERN_MAX + 1) }, { ...good, id: 'f', extra: 1 },
  ]);
  assert.deepEqual(result.map(item => item.id), ['a', 'b', 'f']);
  assert.equal('extra' in result[2], false);
  assert.deepEqual(sanitizeHighlightRules({ not: 'array' }), []);
  const many = Array.from({ length: HIGHLIGHT_RULE_LIMIT + 5 }, (_, index) => ({ ...good, id: `r${index}` }));
  assert.equal(sanitizeHighlightRules(many).length, HIGHLIGHT_RULE_LIMIT);
});

test('compiled rules skip disabled and invalid ones; the first matching rule wins', () => {
  const rules = compileHighlightRules([
    rule({ pattern: 'boot', enabled: false, color: 'gray' }),
    rule({ pattern: '([', regex: true, color: 'purple' }),
    rule({ pattern: 'error', color: 'red' }),
    rule({ pattern: 'err', color: 'yellow' }),
  ]);
  assert.deepEqual(rules.map(item => item.color), ['red', 'yellow']);
  assert.equal(highlightFor('boot ERROR here', rules).color, 'red');
  assert.equal(highlightFor('an err', rules).color, 'yellow');
  assert.equal(highlightFor('boot ok', rules), undefined);
  assert.equal(highlightFor('   ', compileHighlightRules([rule({ pattern: ' ' })])), undefined);
});

test('ESP-IDF and generic presets color levels and words, not look-alikes', () => {
  const esp = compileHighlightRules(espIdfPreset());
  assert.equal(highlightFor('E (1234) wifi: fail', esp).color, 'red');
  assert.equal(highlightFor('W (88) httpd: 404', esp).color, 'yellow');
  assert.equal(highlightFor('I (88) boot: E (1)', esp), undefined);
  assert.equal(highlightFor('e (12) lower', esp), undefined);
  const generic = compileHighlightRules(genericPreset());
  assert.equal(highlightFor('Connection FAILED', generic).color, 'red');
  assert.equal(highlightFor('warning: low heap', generic).color, 'yellow');
  assert.equal(highlightFor('errors are reported in terror', generic), undefined);
});

test('ranges cover wrapped rows and leave an incomplete last line for later', () => {
  const lines = [{ text: 'E (1) long line', row: 0 }, { text: 'I (2) ok', row: 2 }, { text: 'E (3) partial', row: 3 }];
  const rowCount = index => [2, 1, 1][index];
  const rules = compileHighlightRules(espIdfPreset());
  assert.deepEqual(highlightRanges(lines, rowCount, rules, false), [{ row: 0, rows: 2, color: 'red' }]);
  assert.equal(highlightRanges(lines, rowCount, rules, true).length, 2);
});

test('every palette defines readable colors for every rule color', () => {
  const luminance = hex => {
    const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const [name, palette] of Object.entries(HIGHLIGHT_PALETTES)) {
    for (const color of HIGHLIGHT_COLORS) {
      const { background, foreground } = palette[color];
      assert.ok(ratio(background, foreground) >= (name.endsWith('contrast') ? 7 : 4.5), `${name}/${color}`);
    }
  }
});

/** Minimal xterm: rows of text, markers that follow their line, decorations recorded. */
function fakeTerminal(rows) {
  const term = {
    cols: 80, rows, decorations: [], markers: [],
    buffer: { active: { get baseY() { return Math.max(0, term.rows.length - 1); }, cursorY: 0,
      getLine: index => term.rows[index] === undefined ? undefined
        : { translateToString: () => term.rows[index].text, isWrapped: term.rows[index].wrapped } } },
    registerMarker(offset) {
      const marker = { line: term.buffer.active.baseY + offset, isDisposed: false, dispose() { marker.isDisposed = true; } };
      term.markers.push(marker);
      return marker;
    },
    registerDecoration(options) {
      const listeners = [];
      const decoration = { options, disposed: false, onDispose: fn => listeners.push(fn),
        dispose() { decoration.disposed = true; listeners.forEach(fn => fn()); } };
      term.decorations.push(decoration);
      return decoration;
    },
  };
  return term;
}
const live = term => term.decorations.filter(item => !item.disposed);
const row = (text, wrapped = false) => ({ text, wrapped });

test('painter repaints everything, then only paints new complete lines', () => {
  const term = fakeTerminal([row('E (1) a'), row('wrapped tail', true), row('I (2) b'), row('W (3) pa')]);
  const painter = new TerminalHighlighter(term);
  const palette = HIGHLIGHT_PALETTES.dark;
  painter.configure(compileHighlightRules(espIdfPreset()), palette);
  assert.deepEqual(live(term).map(item => [item.options.marker.line, item.options.height, item.options.backgroundColor]),
    [[0, 2, palette.red.background]]);

  // The cursor line completes and a new partial line arrives: only W (3) is new.
  term.rows.push(row(''));
  painter.paintNew();
  assert.deepEqual(live(term).map(item => item.options.marker.line), [0, 3]);
  painter.paintNew();
  assert.equal(live(term).length, 2, 'already painted lines are not painted twice');

  // A rule change disposes all decorations and paints again from the start.
  painter.configure(compileHighlightRules([rule({ pattern: 'I (2)', color: 'green' })]), palette);
  assert.deepEqual(live(term).map(item => [item.options.marker.line, item.options.backgroundColor]), [[2, palette.green.background]]);
  // HEX (no palette) and no rules leave the terminal unpainted.
  painter.configure(compileHighlightRules(espIdfPreset()), undefined);
  assert.equal(live(term).length, 0);
  painter.paintNew();
  assert.equal(live(term).length, 0);
});

test('painter tolerates terminals without the decoration API', () => {
  const painter = new TerminalHighlighter({ cols: 80 });
  painter.configure(compileHighlightRules(espIdfPreset()), HIGHLIGHT_PALETTES.light);
  painter.paintNew();
  painter.dispose();
});

test('rules are persisted and survive the merge with other saved settings', () => {
  const rules = espIdfPreset();
  store.getState().setHighlightRules(rules);
  const { partialize, merge } = store.persist.getOptions();
  const saved = partialize(store.getState());
  assert.deepEqual(saved.highlightRules, rules);
  const merged = merge({ ...saved, theme: 'light' }, store.getState());
  assert.deepEqual(merged.highlightRules, rules);
  assert.equal(merged.theme, 'light');
  assert.deepEqual(merge({}, { ...store.getState(), highlightRules: [] }).highlightRules, []);
});
