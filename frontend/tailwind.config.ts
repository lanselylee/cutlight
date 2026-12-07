import type {Config} from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#111827",
        line: "#d7dde8",
        // the editor (app/edit): a quiet dark grey scale and one accent
        ed: {
          bg: "#0b0b0d",
          panel: "#131316",
          raised: "#1b1b20",
          hover: "#24242a",
          line: "#232329",
          line2: "#303038",
          text: "#ececf1",
          sub: "#a3a3ad",
          mute: "#6e6e79",
        },
        accent: {
          DEFAULT: "#7c6cf6",
          hover: "#8e80f8",
          ink: "#c9c2ff",
        },
      }
    }
  },
  plugins: []
};

export default config;

