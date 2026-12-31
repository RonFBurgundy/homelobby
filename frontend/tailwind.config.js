/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      lineClamp: {
        8: '8',
      },
      colors: {
        obsidian: 'rgb(var(--c-canvas) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        elevated: 'rgb(var(--c-elevated) / <alpha-value>)',
        card: {
          DEFAULT: 'rgb(var(--c-card) / <alpha-value>)',
          hover: 'rgb(var(--c-card-hover) / <alpha-value>)',
        },
        line: {
          DEFAULT: 'rgb(var(--c-border-default) / <alpha-value>)',
          subtle: 'rgb(var(--c-border-subtle) / <alpha-value>)',
          hover: 'rgb(var(--c-accent) / 0.45)',
        },
        ink: {
          DEFAULT: 'rgb(var(--c-text-primary) / <alpha-value>)',
          secondary: 'rgb(var(--c-text-secondary) / <alpha-value>)',
          muted: 'rgb(var(--c-text-muted) / <alpha-value>)',
        },
        amber: {
          DEFAULT: 'rgb(var(--c-accent) / <alpha-value>)',
          glow: 'rgb(var(--c-accent) / 0.25)',
        },
        paper: 'rgb(var(--c-white) / <alpha-value>)',
        scrim: 'rgb(var(--c-black) / <alpha-value>)',
        'status-success': 'rgb(var(--c-success) / <alpha-value>)',
        'status-error': 'rgb(var(--c-error) / <alpha-value>)',
        'status-info': 'rgb(var(--c-info) / <alpha-value>)',
      },
      borderRadius: {
        hair: '2px',
        ctl: '3px',
        card: '4px',
      },
      boxShadow: {
        'led-amber': '0 0 6px rgb(var(--c-accent) / 0.8)',
        'led-amber-soft': '0 0 8px rgb(var(--c-accent) / 0.18)',
        'led-success': '0 0 6px rgb(var(--c-success) / 0.8)',
        'led-success-dim': '0 0 4px rgb(var(--c-success) / 0.5)',
        'led-error': '0 0 6px rgb(var(--c-error) / 0.8)',
        'led-info': '0 0 6px rgb(var(--c-info) / 0.8)',
      },
      fontSize: {
        micro: ['calc(10px * var(--text-scale, 1))', { lineHeight: '1.35' }],
        tiny: ['calc(11px * var(--text-scale, 1))', { lineHeight: '1.35' }],
        xs: ['calc(12px * var(--text-scale, 1))', { lineHeight: '1.4' }],
        compact: ['calc(13px * var(--text-scale, 1))', { lineHeight: '1.4' }],
        sm: ['calc(14px * var(--text-scale, 1))', { lineHeight: '1.45' }],
        base: ['calc(15px * var(--text-scale, 1))', { lineHeight: '1.5' }],
        lg: ['calc(17px * var(--text-scale, 1))', { lineHeight: '1.4' }],
        xl: ['calc(20px * var(--text-scale, 1))', { lineHeight: '1.3' }],
        '2xl': ['calc(24px * var(--text-scale, 1))', { lineHeight: '1.25' }],
        '3xl': ['calc(30px * var(--text-scale, 1))', { lineHeight: '1.2' }],
      },
    },
  },
  plugins: [],
};
