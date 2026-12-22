import type { Config } from "tailwindcss";
const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: { extend: { colors: { ink: "#152333", muted: "#667587", line: "#e7edf1", canvas: "#f6f8fa", teal: "#087e78" }, boxShadow: { soft: "0 1px 3px rgba(20, 41, 58, .05)" } } },
  plugins: [],
};
export default config;
