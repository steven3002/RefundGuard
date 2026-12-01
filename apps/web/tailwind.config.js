/**
 * Design tokens. The palette is the mood board's (near-black ink, white, greys, lavender and yellow)
 * with fixed status colours. Lavender is kept for one meaning only, "the limit held", darkened to
 * #7151EF so it reads as text; every pair is checked for WCAG 2.2 AA contrast.
 * @type {import('tailwindcss').Config}
 */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#FFFFFF",
        panel: "#F2F2F2",
        ink: "#111111",
        muted: { DEFAULT: "#555555", dark: "#A3A3A3" },
        line: "#E5E5E5",
        control: "#888888",
        yellow: "#FACC15",
        held: { DEFAULT: "#7151EF", tint: "#F6F4FF" },
        checking: { DEFAULT: "#555555", tint: "#EBEBEB" },
        attention: { DEFAULT: "#8A4B00", tint: "#FEF3D6" },
        danger: { DEFAULT: "#B42318", tint: "#FDECEA" },
      },
      fontFamily: {
        sans: ['"Inter Variable"', "Inter", "system-ui", "-apple-system", '"Segoe UI"', "Roboto", "sans-serif"],
        display: ["Anton", "Impact", '"Arial Narrow"', "sans-serif"],
        mono: ['"Space Mono"', "ui-monospace", "Menlo", "Consolas", "monospace"],
      },
      borderRadius: { card: "24px", pill: "999px" },
      transitionTimingFunction: { out: "cubic-bezier(0.2, 0, 0, 1)" },
      maxWidth: { page: "1200px", prose: "68ch" },
    },
  },
  plugins: [],
};
