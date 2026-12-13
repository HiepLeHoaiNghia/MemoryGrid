// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261109-desktop-ui-raycast-redesign
/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        canvas: "#020617",
        surface: {
          DEFAULT: "#090d16",
          elevated: "#0f172a",
          hover: "#1e293b",
        },
        line: {
          DEFAULT: "rgba(255, 255, 255, 0.08)",
          strong: "rgba(255, 255, 255, 0.15)",
        },
      },
    },
  },
  plugins: [],
};
