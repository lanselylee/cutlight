import type {Config} from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        serif: ["Iowan Old Style", "Hoefler Text", "Baskerville", "Songti SC", "Georgia", "serif"],
      },
      colors: {
        ink: "#111827",
        line: "#d7dde8",
        // the editor (app/edit): Monet's water lilies. The values are CSS variables (app/globals.css) so the
        // editor can be the pond at dusk (dark) or in the morning (light).
        ed: {
          bg: "rgb(var(--ed-bg) / <alpha-value>)",
          panel: "rgb(var(--ed-panel) / <alpha-value>)",
          raised: "rgb(var(--ed-raised) / <alpha-value>)",
          hover: "rgb(var(--ed-hover) / <alpha-value>)",
          line: "rgb(var(--ed-line) / <alpha-value>)",
          line2: "rgb(var(--ed-line2) / <alpha-value>)",
          text: "rgb(var(--ed-text) / <alpha-value>)",
          sub: "rgb(var(--ed-sub) / <alpha-value>)",
          mute: "rgb(var(--ed-mute) / <alpha-value>)",
        },
        accent: {
          DEFAULT: "rgb(var(--accent) / <alpha-value>)", // water lily rose
          hover: "rgb(var(--accent-hover) / <alpha-value>)",
          ink: "rgb(var(--accent-ink) / <alpha-value>)", // accent-coloured text on the page
        },
        "on-accent": "rgb(var(--on-accent) / <alpha-value>)", // text on an accent button
        monet: {
          lily: "rgb(var(--m-lily) / <alpha-value>)", // the flowers
          wisteria: "rgb(var(--m-wisteria) / <alpha-value>)", // violet reflections
          pad: "rgb(var(--m-pad) / <alpha-value>)", // lily pads
          sun: "rgb(var(--m-sun) / <alpha-value>)", // gold light on the water
          water: "rgb(var(--m-water) / <alpha-value>)", // sky in the water
          coral: "rgb(var(--m-coral) / <alpha-value>)", // warnings, errors
        },
      }
    }
  },
  plugins: []
};

export default config;

