import type { Config } from "tailwindcss";

/* HomeBot theme: the colours live in app/globals.css; here they get Tailwind names. */
const rgb = (name: string) => `rgb(var(--hb-${name}-rgb) / <alpha-value>)`;
const faded = (name: string) => `rgb(var(--hb-${name}-rgb) / calc(var(--hb-${name}-a) * <alpha-value>))`;

const accent = { DEFAULT: rgb("accent"), foreground: "hsl(var(--primary-foreground))" };

const config: Config = {
  darkMode: ["class"],
  content: [
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        /* HomeBot names */
        ink: { DEFAULT: "var(--hb-ink)", muted: "var(--hb-muted)" },
        track: "var(--hb-track)",
        tint: rgb("accent"),
        violet: { DEFAULT: rgb("violet") },
        ok: rgb("ok"),
        warn: rgb("warn"),
        danger: rgb("danger"),
        nav: "var(--hb-nav)",
        chip: "var(--hb-chip)",
        segment: { DEFAULT: "var(--hb-segment)", ink: "var(--hb-segment-ink)" },
        lights: { ink: "var(--hb-lights-ink)", muted: "var(--hb-lights-muted)" },
        air: { ink: "var(--hb-air-ink)", muted: "var(--hb-air-muted)" },

        /* older names, mapped onto the palette */
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground) / <alpha-value>)",
        "true-black": "#000000",
        "cyber-yellow": rgb("accent"),
        "retro-red": rgb("danger"),
        border: faded("line"),
        input: faded("line"),
        ring: "hsl(var(--ring))",
        primary: accent,
        secondary: { DEFAULT: rgb("violet"), foreground: "hsl(var(--primary-foreground))" },
        destructive: {
          DEFAULT: "hsl(var(--destructive) / <alpha-value>)",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted) / <alpha-value>)",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent) / <alpha-value>)",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: { DEFAULT: rgb("card"), foreground: "var(--hb-ink)", espresso: rgb("card") },
        canvas: rgb("canvas"),
        elevated: rgb("elevated"),
        "gauge-track": "var(--gauge-track)",
        "status-heart-bg": "var(--status-heart-bg)",
        "accent-orange": rgb("accent"),
        "accent-amber": rgb("warn"),
        "muted-taupe": rgb("muted"),
        "subtle-taupe": rgb("secondary"),
        "status-live": rgb("danger"),
        "status-heart-fg": rgb("danger"),
      },
      backgroundImage: {
        backdrop: "var(--hb-backdrop)",
        "grad-card": "var(--hb-card)",
        "grad-selection": "var(--hb-selection)",
        "grad-lights": "var(--hb-lights)",
        "grad-air": "var(--hb-air)",
        "grad-bars": "var(--hb-bars)",
        "grad-now": "var(--hb-bar-now)",
      },
      boxShadow: {
        soft: "var(--hb-shadow)",
        pop: "0 16px 40px rgba(10, 20, 60, 0.22)",
      },
      fontFamily: {
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
        sans: ["-apple-system", "BlinkMacSystemFont", '"SF Pro Text"', '"Segoe UI"', "Roboto", "Helvetica", "Arial", "sans-serif"],
      },
      borderRadius: {
        card: "26px",
        tile: "16px",
        bento: "26px",
        media: "16px",
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [
    require("@tailwindcss/container-queries"),
  ],
};

export default config;
