import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(TEST_DIR, '../..');

/**
 * Intentionally static `<ArtCard>` usages, keyed by `relative/path.tsx:line`.
 * Every entry requires a one-line comment explaining why it should not be clickable.
 */
const STATIC_ART_CARD_ALLOWLIST: Readonly<Record<string, string>> = {};

function collectNonTestTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') {
        continue;
      }
      results.push(...collectNonTestTsxFiles(fullPath));
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.tsx') &&
      !entry.name.endsWith('.test.tsx') &&
      !entry.name.endsWith('.spec.tsx')
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

interface ArtCardMatch {
  readonly line: number;
  readonly topLevelProps: string;
}

function findArtCardElements(source: string): ArtCardMatch[] {
  const matches: ArtCardMatch[] = [];
  const tagRegex = /<ArtCard(?=[\s/>])/g;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(source)) !== null) {
    const startIdx = match.index;
    const line = source.slice(0, startIdx).split('\n').length;
    let i = startIdx + '<ArtCard'.length;
    let braceDepth = 0;
    let quote: string | null = null;
    let topLevelProps = '';

    while (i < source.length) {
      const ch = source[i] ?? '';
      const next = source[i + 1] ?? '';

      if (quote !== null) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
        i += 1;
        continue;
      }

      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
        if (braceDepth === 0) {
          topLevelProps += ch;
        }
        i += 1;
        continue;
      }

      if (ch === '{') {
        braceDepth += 1;
        if (braceDepth === 1 && source.slice(i, i + 4) === '{...') {
          topLevelProps += '{...';
        }
        i += 1;
        continue;
      }

      if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        i += 1;
        continue;
      }

      if (braceDepth === 0) {
        if (ch === '/' && next === '>') {
          break;
        }
        if (ch === '>') {
          break;
        }
        topLevelProps += ch;
      }

      i += 1;
    }

    matches.push({ line, topLevelProps });
  }

  return matches;
}

describe('clickable-cards guard', () => {
  it('ensures every <ArtCard> in non-test .tsx files has onOpen or a prop spread', () => {
    const files = collectNonTestTsxFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const filePath of files) {
      const source = fs.readFileSync(filePath, 'utf8');
      const relPath = path.relative(SRC_ROOT, filePath).replace(/\\/g, '/');
      for (const card of findArtCardElements(source)) {
        const key = `${relPath}:${card.line}`;
        if (key in STATIC_ART_CARD_ALLOWLIST) {
          continue;
        }
        const hasOnOpen = /\bonOpen\s*=/.test(card.topLevelProps);
        const hasSpread = card.topLevelProps.includes('{...');
        if (!hasOnOpen && !hasSpread) {
          violations.push(key);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
