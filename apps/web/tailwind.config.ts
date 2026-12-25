import type { Config } from "tailwindcss";
const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "rgb(var(--ss-ink-rgb) / <alpha-value>)",
        muted: "rgb(var(--ss-muted-rgb) / <alpha-value>)",
        line: "rgb(var(--ss-line-rgb) / <alpha-value>)",
        canvas: "rgb(var(--ss-canvas-rgb) / <alpha-value>)",
        accent: "rgb(var(--ss-accent-rgb) / <alpha-value>)",
        teal: "rgb(var(--ss-accent-rgb) / <alpha-value>)",
      },
      borderRadius: {
        lg: "0.5rem",
        xl: "0.5rem",
        "2xl": "0.625rem",
      },
      boxShadow: {
        soft: "0 1px 2px rgb(15 23 42 / 4%)",
      },
    },
  },
  plugins: [],
};
export default config;
