/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Vitest compiles CSS imports to empty strings, so stylesheets are read from disk.
const indexCss = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
const tailwindConfig = readFileSync(new URL('../../../tailwind.config.js', import.meta.url), 'utf8');

const scripts = import.meta.glob<string>(
  ['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}', '!../../**/__tests__/**'],
  { query: '?raw', import: 'default', eager: true },
);
const stylesheets = Object.keys(import.meta.glob('../../**/*.css'));
const sources: Record<string, string> = { ...scripts, '../../index.css': indexCss };

const HEX_LITERAL = /#[0-9a-fA-F]{3,8}\b/g;
// rgb()/rgba() with a numeric first argument; `rgb(var(--c-x) / a)` token references are allowed.
const RGB_LITERAL = /rgba?\(\s*[0-9]/g;

/** Files allowed to carry literal colours. Intentionally empty: all colours come from the token block. */
const ALLOWLIST: readonly string[] = [];

describe('theme tokens guard', () => {
  it('scans a meaningful number of source files', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
  });

  it('knows every stylesheet in src (index.css is the only one)', () => {
    expect(stylesheets).toEqual(['../../index.css']);
  });

  it('has no hex or rgb literal colours in non-test frontend sources', () => {
    const offenders: string[] = [];
    for (const [file, raw] of Object.entries(sources)) {
      if (ALLOWLIST.some((allowed) => file.endsWith(allowed))) continue;
      const lines = raw.split('\n');
      lines.forEach((line, index) => {
        if (HEX_LITERAL.test(line) || RGB_LITERAL.test(line)) {
          offenders.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}`);
        }
        HEX_LITERAL.lastIndex = 0;
        RGB_LITERAL.lastIndex = 0;
      });
    }
    expect(offenders).toEqual([]);
  });
});

describe('theme class guard', () => {
  const classSources = Object.entries(scripts);
  const PALETTE = 'red|green|blue|yellow|purple|pink|indigo|gray|slate|zinc|neutral|stone|orange|emerald|teal|cyan|sky|violet|fuchsia|rose|lime';
  const rules: ReadonlyArray<readonly [string, RegExp]> = [
    ['arbitrary text size (use text-micro/text-tiny/...)', /text-\[\d+px\]/],
    ['arbitrary radius (use rounded-hair/ctl/card)', /rounded-\[\d+px\]/],
    ['default palette colour (use theme tokens)', new RegExp(`(?:text|bg|border|ring|from|to|via|fill|stroke)-(?:${PALETTE})-\\d{2,3}`)],
    ['text-white / bg-white (use text-ink / bg-paper)', /(?<![\w-])(?:text|bg)-white(?![\w-])/],
    ['arbitrary CSS variable class (use the named utility)', /\[var\(--/],
  ];

  it.each(rules)('has no %s', (_label, pattern) => {
    const offenders: string[] = [];
    for (const [file, raw] of classSources) {
      raw.split('\n').forEach((line, index) => {
        if (pattern.test(line)) offenders.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

describe('default theme token values', () => {
  const channels: Record<string, string> = {
    '--c-canvas': '10 10 10', // #0a0a0a
    '--c-surface': '18 18 18', // #121212
    '--c-elevated': '24 24 24', // #181818
    '--c-card': '20 20 20', // #141414
    '--c-card-hover': '28 28 28', // #1c1c1c
    '--c-border-subtle': '34 34 34', // #222222
    '--c-border-default': '42 42 42', // #2a2a2a
    '--c-text-primary': '255 255 255', // #ffffff
    '--c-text-secondary': '163 163 163', // #a3a3a3
    '--c-text-muted': '102 102 102', // #666666
    '--c-accent': '229 160 13', // #e5a00d
    '--c-success': '34 197 94', // #22c55e
    '--c-error': '239 68 68', // #ef4444
    '--c-info': '96 165 250', // #60a5fa
  };

  it.each(Object.entries(channels))('%s defaults to %s', (name, value) => {
    const match = new RegExp(`${name}:\\s*([^;]+);`).exec(indexCss);
    expect(match?.[1]?.trim()).toBe(value);
  });

  it('derives the named variables from the channel tokens', () => {
    expect(indexCss).toContain('--bg-canvas: rgb(var(--c-canvas));');
    expect(indexCss).toContain('--accent: rgb(var(--c-accent));');
    expect(indexCss).toContain('--accent-amber: var(--accent);');
    expect(indexCss).toContain('--accent-amber-glow: rgb(var(--c-accent) / 0.25);');
    expect(indexCss).toContain('--border-hover: rgb(var(--c-accent) / 0.45);');
  });

  it('wires every tailwind colour to a channel token', () => {
    expect(tailwindConfig).not.toMatch(HEX_LITERAL);
    expect(tailwindConfig).not.toMatch(RGB_LITERAL);
    for (const token of Object.keys(channels)) {
      expect(tailwindConfig).toContain(`var(${token})`);
    }
  });
});
