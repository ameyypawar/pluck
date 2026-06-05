/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/**/*.{ts,tsx}",
    "./sidepanel.tsx",
    "./popup.tsx"
  ],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"]
      },
      colors: {
        background: "#f9fafb",
        surface: "#ffffff",
        "surface-2": "#f3f4f6",
        accent: "#2563eb",
        "accent-hover": "#1d4ed8",
        "accent-light": "#3b82f6",
        border: "#e5e7eb",
        "border-strong": "#d1d5db",
        text: "#111827",
        muted: "#6b7280",
        "muted-2": "#9ca3af"
      },
      borderRadius: {
        card: "10px"
      },
      boxShadow: {
        card: "0 1px 3px rgba(0,0,0,0.08), 0 1px 2px rgba(0,0,0,0.04)"
      }
    }
  },
  plugins: []
}
