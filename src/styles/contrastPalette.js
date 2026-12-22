// Paletas usadas pelo tailwind.config.js e pelos testes de contraste.
// As famílias abaixo passam a vir de variáveis CSS: o tema normal mantém os
// valores do Tailwind e a classe `contrast-more` no <html> troca os valores,
// sem editar cada componente.
import colors from 'tailwindcss/colors.js';

export const NEUTRAL_FAMILY = 'slate';
export const ACCENT_FAMILIES = [
  'blue', 'emerald', 'red', 'amber', 'violet', 'purple', 'yellow', 'green',
  'orange', 'cyan', 'rose', 'teal', 'sky', 'pink', 'fuchsia',
];
const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];

export function hexToTriplet(hex) {
  const value = hex.replace('#', '');
  return [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16)).join(' ');
}

const variable = (family, shade) => `--c-${family}-${shade}`;

/** Escalas para `theme.extend.colors`, com suporte a opacidade (`bg-slate-900/50`). */
export function colorTheme() {
  const theme = {};
  for (const family of [NEUTRAL_FAMILY, ...ACCENT_FAMILIES]) {
    theme[family] = Object.fromEntries(SHADES.map(shade => [shade, `rgb(var(${variable(family, shade)}) / <alpha-value>)`]));
  }
  return theme;
}

// Neutros em alto contraste: no claro, texto e bordas escurecem; no escuro,
// fundos ficam pretos e textos e bordas clareiam.
export const HIGH_CONTRAST_NEUTRAL = {
  light: {
    50: '255 255 255', 100: '241 245 249', 200: '120 134 156', 300: '71 85 105',
    400: '51 65 85', 500: '30 41 59', 600: '15 23 42', 700: '2 6 23',
    800: '0 0 0', 900: '0 0 0', 950: '0 0 0',
  },
  dark: {
    50: '255 255 255', 100: '255 255 255', 200: '255 255 255', 300: '255 255 255',
    400: '241 245 249', 500: '226 232 240', 600: '203 213 225', 700: '110 124 146',
    800: '90 104 126', 900: '10 10 14', 950: '0 0 0',
  },
};

// Cores de estado: no claro, tons médios viram tons escuros; no escuro, tons
// médios usados como texto clareiam. Tons de fundo de botão (600+) no escuro
// ficam como estão para manter texto branco legível.
export const HIGH_CONTRAST_ACCENT = {
  light: { 400: '700', 500: '800', 600: '800', 700: '800' },
  dark: { 300: '200', 400: '300', 500: '300' },
};

export function triplet(family, shade, mode = 'normal') {
  if (family === NEUTRAL_FAMILY && mode !== 'normal') return HIGH_CONTRAST_NEUTRAL[mode][shade];
  if (mode !== 'normal') {
    const mapped = HIGH_CONTRAST_ACCENT[mode][shade];
    if (mapped) return hexToTriplet(colors[family][mapped]);
  }
  return hexToTriplet(colors[family][shade]);
}

/** Regras base: valores normais em :root e substituições do alto contraste. */
export function contrastVariables() {
  const rules = { ':root': {}, '.contrast-more:not(.dark)': {}, '.contrast-more.dark': {} };
  for (const family of [NEUTRAL_FAMILY, ...ACCENT_FAMILIES]) {
    for (const shade of SHADES) {
      rules[':root'][variable(family, shade)] = triplet(family, shade);
      for (const [selector, mode] of [['.contrast-more:not(.dark)', 'light'], ['.contrast-more.dark', 'dark']]) {
        const value = triplet(family, shade, mode);
        if (value !== rules[':root'][variable(family, shade)]) rules[selector][variable(family, shade)] = value;
      }
    }
  }
  return rules;
}

/** Razão de contraste WCAG entre dois tripletos "r g b". */
export function contrastRatio(a, b) {
  const luminance = value => {
    const [r, g, b2] = value.split(' ').map(Number).map(c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b2;
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
