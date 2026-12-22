import plugin from 'tailwindcss/plugin';
import { colorTheme, contrastVariables } from './src/styles/contrastPalette.js';

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],

  darkMode: 'class',
  
  theme: {
    extend: {
      // Cores via variáveis CSS para o alto contraste (src/styles/contrastPalette.js).
      colors: colorTheme(),
      animation: {
        'spin-smooth': 'spin 650ms cubic-bezier(0.4, 0, 0.2, 1) infinite',
      },
    },
  },
  plugins: [plugin(({ addBase }) => addBase(contrastVariables()))],
}
