import type { Config } from 'tailwindcss';

// Colours are CSS variables from theme.css (semantic and component tokens only, never the --ref-* palette). They resolve to plain hex, so Tailwind opacity modifiers such as
// `bg-primary/10` cannot work with them (and silently emit nothing); use the dedicated tokens
// instead: `bg-accent-soft`, `hover:bg-hover`.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    borderRadius: {
      none: '0',
      xs: 'var(--radius-xs)',
      sm: 'var(--radius-sm)',
      DEFAULT: 'var(--radius-xs)',
      md: 'var(--radius-md)',
      lg: 'var(--radius-lg)',
      xl: 'var(--radius-xl)',
      full: '9999px',
    },
    extend: {
      colors: {
        gold: 'var(--gold)',
        'on-gold': 'var(--on-gold)',
        ok: 'var(--ok)',
        warn: 'var(--warn)',
        bad: 'var(--bad)',
        muted: 'var(--muted)',
        primary: 'var(--primary)',
        'primary-foreground': 'var(--primary-foreground)',
        accent: 'var(--accent)',
        'accent-soft': 'var(--accent-soft)',
        'accent-fill': 'var(--accent-fill)',
        'on-accent': 'var(--on-accent)',
        fab: 'var(--fab)',
        'on-fab': 'var(--on-fab)',
        vio: 'var(--vio)',
        'vio-bg': 'var(--vio-bg)',
        ink2: 'var(--ink2)',
        background: 'var(--background)',
        foreground: 'var(--foreground)',
        card: 'var(--card)',
        'card-foreground': 'var(--card-foreground)',
        hover: 'var(--hover)',
        soft: 'var(--soft)',
        control: 'var(--control)',
        field: 'var(--field)',
        edge: 'var(--edge)',
        'ok-bg': 'var(--ok-bg)',
        'warn-bg': 'var(--warn-bg)',
        'bad-bg': 'var(--bad-bg)',
        'blue-bg': 'var(--blue-bg)',
        blue: 'var(--blue)',
        border: 'var(--border)',
        track: 'var(--track)',
        'on-bad': 'var(--on-bad)',
        hero: 'var(--hero)',
        'on-hero': 'var(--on-hero)',
        'on-hero-muted': 'var(--on-hero-muted)',
        'hero-chip': 'var(--hero-chip)',
        'hero-icon': 'var(--hero-icon)',
        'hero-action': 'var(--hero-action)',
        'on-hero-action': 'var(--on-hero-action)',
        input: 'var(--input)',
        ring: 'var(--ring)',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        // hover lift for clickable cards, popovers and dialogs
        lift: 'var(--shadow-lift)',
      },
      // the type scale beyond Tailwind's own xs/sm/base/lg/xl (DESIGN.md); size only, no line height
      fontSize: {
        '2xs': '0.6875rem',
        meta: '0.8125rem',
        body: '0.9375rem',
        lead: '1.0625rem',
        title: '1.1875rem',
        heading: '1.375rem',
        figure: '1.75rem',
        'figure-lg': '2.25rem',
        display: '2.625rem',
      },
      // wrong-PIN feedback on the PIN dots (motion-safe only)
      keyframes: {
        shake: { '0%, 100%': { transform: 'translateX(0)' }, '20%, 60%': { transform: 'translateX(-6px)' }, '40%, 80%': { transform: 'translateX(6px)' } },
      },
      animation: { shake: 'shake 0.4s ease-in-out' },
      fontFamily: {
        sans: ['var(--font-sans)'],
      },
    },
  },
  plugins: [],
} satisfies Config;
