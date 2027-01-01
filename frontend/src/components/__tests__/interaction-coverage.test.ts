/**
 * Interaction coverage ratchet.
 *
 * Frontend skill Phase 7 and CLAUDE.md invariant 8 require every user control
 * (`onClick=`, `onChange=`, `onSubmit=`) to be exercised by a `happy-dom`
 * interaction test.
 *
 * A component file counts as covered only when a `happy-dom` test file either:
 * 1. imports it DIRECTLY with a value import (`import type` and `{ type X }`
 *    do not count; an `index.ts` barrel is resolved one level, and only the
 *    names actually imported count); or
 * 2. names one of its exported components (identifier or string, not a
 *    comment) AND value-imports a module that renders that component in its
 *    own JSX (depth 1, no further).
 *
 * `UNCOVERED_ALLOWLIST` freezes the legacy set of interactive component files
 * that are not yet covered. This list may ONLY shrink:
 * - Never add new entries to `UNCOVERED_ALLOWLIST` (write a `happy-dom` test
 *   for new or modified interactive components instead).
 * - When you add a `happy-dom` test that covers an allow-listed file (or
 *   delete the file), remove it from `UNCOVERED_ALLOWLIST`.
 *
 * 2026-12-30: one-time regrowth of the list. The previous rule counted
 * transitive (depth 3) and type-only imports as coverage, so components left
 * the list without any click test of their own.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(TEST_DIR, '../..');
const REPO_ROOT = path.resolve(SRC_ROOT, '../..');

// Regenerated once on 2026-12-30 when the coverage rule was tightened (see the
// header). The growth was allowed only because the old rule was wrong.
const UNCOVERED_ALLOWLIST: readonly string[] = [];

const INTERACTIVE_PROP_RE = /\b(?:onClick|onChange|onSubmit)=/;

function toRepoRelative(absPath: string): string {
  return path.relative(REPO_ROOT, absPath).replace(/\\/g, '/');
}

function walkFiles(
  dir: string,
  predicate: (entryName: string, fullPath: string) => boolean,
  skipDirs: ReadonlySet<string> = new Set(['node_modules']),
): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) {
        continue;
      }
      results.push(...walkFiles(fullPath, predicate, skipDirs));
    } else if (entry.isFile() && predicate(entry.name, fullPath)) {
      results.push(fullPath);
    }
  }
  return results;
}

function collectInteractiveComponentFiles(): string[] {
  const tsxFiles = walkFiles(
    SRC_ROOT,
    (name) =>
      name.endsWith('.tsx') && !name.endsWith('.test.tsx') && !name.endsWith('.spec.tsx'),
    new Set(['__tests__', 'node_modules']),
  );

  return tsxFiles.filter((filePath) => {
    const source = fs.readFileSync(filePath, 'utf8');
    return INTERACTIVE_PROP_RE.test(source);
  });
}

function collectHappyDomTestFiles(): string[] {
  const testFiles = walkFiles(
    SRC_ROOT,
    (name) =>
      name.endsWith('.test.ts') ||
      name.endsWith('.test.tsx') ||
      name.endsWith('.spec.ts') ||
      name.endsWith('.spec.tsx'),
  );

  return testFiles.filter((filePath) => {
    const head = fs.readFileSync(filePath, 'utf8').split('\n', 5).join('\n');
    return head.includes('@vitest-environment happy-dom');
  });
}

function resolveRelativeModule(fromFile: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

interface ValueImport {
  /** Resolved file the binding comes from (barrels already followed). */
  file: string;
  /** Local binding name; null for side-effect, namespace-less barrel or dynamic imports. */
  local: string | null;
}

const sourceCache = new Map<string, ts.SourceFile>();

function parseSource(filePath: string): ts.SourceFile {
  let source = sourceCache.get(filePath);
  if (source === undefined) {
    source = ts.createSourceFile(
      filePath,
      fs.readFileSync(filePath, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    sourceCache.set(filePath, source);
  }
  return source;
}

function visit(node: ts.Node, callback: (child: ts.Node) => void): void {
  callback(node);
  ts.forEachChild(node, (child) => visit(child, callback));
}

function isBarrel(filePath: string): boolean {
  const name = path.basename(filePath);
  return name === 'index.ts' || name === 'index.tsx';
}

function exportsName(filePath: string, name: string): boolean {
  return parseSource(filePath).statements.some((statement) => {
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    if (!modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
      return false;
    }
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      return statement.name?.text === name;
    }
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.some(
        (declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name,
      );
    }
    return false;
  });
}

/** Follow one level of barrel re-exports for a single imported name. */
function resolveExport(target: string, name: string): string {
  if (!isBarrel(target)) {
    return target;
  }
  for (const statement of parseSource(target).statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.isTypeOnly ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const source = resolveRelativeModule(target, statement.moduleSpecifier.text);
    if (source === null) {
      continue;
    }
    const clause = statement.exportClause;
    if (clause === undefined) {
      if (exportsName(source, name)) {
        return source;
      }
    } else if (ts.isNamedExports(clause)) {
      const element = clause.elements.find((e) => !e.isTypeOnly && e.name.text === name);
      if (element !== undefined) {
        return source;
      }
    }
  }
  return target;
}

/** Relative value imports of a file. Type-only imports and specifiers are ignored. */
function collectValueImports(filePath: string): ValueImport[] {
  const imports: ValueImport[] = [];
  const resolve = (specifier: ts.Expression): string | null =>
    ts.isStringLiteral(specifier) && specifier.text.startsWith('.')
      ? resolveRelativeModule(filePath, specifier.text)
      : null;

  visit(parseSource(filePath), (node) => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0];
      const target = argument === undefined ? null : resolve(argument);
      if (target !== null) {
        imports.push({ file: target, local: null });
      }
      return;
    }
    if (!ts.isImportDeclaration(node)) {
      return;
    }
    const target = resolve(node.moduleSpecifier);
    const clause = node.importClause;
    if (target === null || clause?.isTypeOnly) {
      return;
    }
    if (clause === undefined) {
      imports.push({ file: target, local: null });
      return;
    }
    if (clause.name !== undefined) {
      imports.push({ file: resolveExport(target, 'default'), local: clause.name.text });
    }
    const bindings = clause.namedBindings;
    if (bindings === undefined) {
      return;
    }
    if (ts.isNamespaceImport(bindings)) {
      imports.push({ file: target, local: bindings.name.text });
      return;
    }
    for (const element of bindings.elements) {
      if (!element.isTypeOnly) {
        const exported = (element.propertyName ?? element.name).text;
        imports.push({ file: resolveExport(target, exported), local: element.name.text });
      }
    }
  });
  return imports;
}

function collectJsxTags(filePath: string): Set<string> {
  const tags = new Set<string>();
  visit(parseSource(filePath), (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      tags.add(node.tagName.getText());
    }
  });
  return tags;
}

/** Words appearing in identifiers and string literals (comments and imports excluded). */
function collectMentionedWords(filePath: string): Set<string> {
  const words = new Set<string>();
  for (const statement of parseSource(filePath).statements) {
    if (ts.isImportDeclaration(statement)) {
      continue;
    }
    visit(statement, (node) => {
      if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) {
        for (const word of node.text.match(/\w+/g) ?? []) {
          words.add(word);
        }
      }
    });
  }
  return words;
}

function collectCoveredFiles(componentFiles: readonly string[]): Set<string> {
  const covered = new Set<string>();
  const components = new Set(componentFiles);

  for (const testFile of collectHappyDomTestFiles()) {
    const mentioned = collectMentionedWords(testFile);
    for (const { file: imported } of collectValueImports(testFile)) {
      covered.add(imported);

      const tags = collectJsxTags(imported);
      for (const rendered of collectValueImports(imported)) {
        if (
          rendered.local !== null &&
          components.has(rendered.file) &&
          tags.has(rendered.local) &&
          [...mentioned].some((word) => /^[A-Z]/.test(word) && exportsName(rendered.file, word))
        ) {
          covered.add(rendered.file);
        }
      }
    }
  }

  return covered;
}

describe('interaction-coverage ratchet', () => {
  const componentFiles = collectInteractiveComponentFiles();
  const interactiveFiles = componentFiles.map(toRepoRelative).sort();
  const coveredFiles = new Set(Array.from(collectCoveredFiles(componentFiles), toRepoRelative));
  const allowlistSet = new Set(UNCOVERED_ALLOWLIST);

  it('every interactive component is covered by a click test or listed', () => {
    const uncovered = interactiveFiles.filter(
      (file) => !coveredFiles.has(file) && !allowlistSet.has(file),
    );

    expect(
      uncovered,
      `Add a happy-dom interaction test (frontend skill Phase 7) for:\n${uncovered.join('\n')}`,
    ).toEqual([]);
  });

  it('the allow-list only shrinks', () => {
    const stale = UNCOVERED_ALLOWLIST.filter((file) => {
      const absPath = path.resolve(REPO_ROOT, file);
      return coveredFiles.has(file) || !fs.existsSync(absPath);
    });

    expect(
      stale,
      `Remove it from UNCOVERED_ALLOWLIST:\n${stale.join('\n')}`,
    ).toEqual([]);
  });
});
