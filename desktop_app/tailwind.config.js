/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        brand: { DEFAULT: "#ffa30f", dark: "#d9860a" },
        acero: { corrida: "#c9a227", baston: "#1f5fa8" },
      },
      fontFamily: {
        ui: ['"Segoe UI"', "system-ui", "sans-serif"],
        mono: ['"Cascadia Mono"', "Consolas", "monospace"],
        serif: ['"Latin Modern Roman"', '"CMU Serif"', "Cambria", "Georgia", "serif"],
      },
      fontSize: { xxs: ["10px", "13px"], xs2: ["11px", "14px"] },
    },
  },
  plugins: [],
};
