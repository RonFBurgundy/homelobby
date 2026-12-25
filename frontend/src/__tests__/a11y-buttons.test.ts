import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const BUTTON_TAGS = new Set(['button', 'ToolButton']);
const NAME_ATTRS = new Set(['aria-label', 'aria-labelledby', 'title', 'label', 'ariaLabel']);
const KEY_ATTRS = new Set(['onKeyDown', 'onKeyUp', 'onKeyPress']);

const SOURCES = import.meta.glob<string>(['../**/*.tsx', '!../**/__tests__/**', '!../**/*.test.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

function tagName(el: ts.JsxOpeningLikeElement): string {
  return el.tagName.getText();
}

function attrNames(el: ts.JsxOpeningLikeElement): Set<string> {
  const names = new Set<string>();
  for (const prop of el.attributes.properties) {
    if (ts.isJsxAttribute(prop)) names.add(prop.name.getText());
    // A spread may carry an accessible name; treat it as labelled so only provable gaps fail.
    else names.add('aria-label');
  }
  return names;
}

function hasStringAttr(el: ts.JsxOpeningLikeElement, name: string, value: string): boolean {
  return el.attributes.properties.some(
    (p) =>
      ts.isJsxAttribute(p) &&
      p.name.getText() === name &&
      p.initializer !== undefined &&
      ts.isStringLiteral(p.initializer) &&
      p.initializer.text === value,
  );
}

function hasNonEmptyAlt(el: ts.JsxOpeningLikeElement): boolean {
  return el.attributes.properties.some(
    (p) =>
      ts.isJsxAttribute(p) &&
      p.name.getText() === 'alt' &&
      !(p.initializer && ts.isStringLiteral(p.initializer) && p.initializer.text.trim() === ''),
  );
}

/** Whether an expression inside JSX can render visible text (icons and other pure JSX do not). */
function expressionHasText(expr: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(expr)) return expressionHasText(expr.expression);
  if (ts.isConditionalExpression(expr)) {
    return expressionHasText(expr.whenTrue) || expressionHasText(expr.whenFalse);
  }
  if (
    ts.isBinaryExpression(expr) &&
    (expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
      expr.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
  ) {
    return expressionHasText(expr.right);
  }
  if (ts.isJsxElement(expr) || ts.isJsxSelfClosingElement(expr) || ts.isJsxFragment(expr)) {
    return nodeHasText(expr);
  }
  if (expr.kind === ts.SyntaxKind.NullKeyword || expr.kind === ts.SyntaxKind.FalseKeyword) return false;
  return true;
}

function nodeHasText(node: ts.Node): boolean {
  if (ts.isJsxText(node)) return node.text.trim() !== '';
  if (ts.isJsxExpression(node)) return node.expression ? expressionHasText(node.expression) : false;
  if (ts.isJsxSelfClosingElement(node)) return tagName(node) === 'img' && hasNonEmptyAlt(node);
  if (ts.isJsxElement(node)) {
    if (tagName(node.openingElement) === 'img' && hasNonEmptyAlt(node.openingElement)) return true;
    return node.children.some(nodeHasText);
  }
  if (ts.isJsxFragment(node)) return node.children.some(nodeHasText);
  return false;
}

/** True when the children can render visible text (literal text, or an expression that is not purely JSX). */
function hasTextContent(children: readonly ts.JsxChild[]): boolean {
  return children.some(nodeHasText);
}

export function findUnlabelledButtons(source: string, fileName = 'file.tsx'): number[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const lineOf = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const tag = tagName(opening);
      const children = ts.isJsxElement(node) ? node.children : [];
      const attrs = attrNames(opening);
      if (BUTTON_TAGS.has(tag)) {
        const named = [...NAME_ATTRS].some((a) => attrs.has(a));
        if (!named && !hasTextContent(children)) lines.push(lineOf(opening));
      } else if ((tag === 'div' || tag === 'span') && attrs.has('onClick')) {
        const decorative = attrs.has('aria-hidden') || hasStringAttr(opening, 'role', 'presentation');
        const interactive = decorative || (attrs.has('role') && [...KEY_ATTRS].some((a) => attrs.has(a)));
        if (!interactive) lines.push(lineOf(opening));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

describe('icon-only buttons are labelled', () => {
  it('flags an unlabelled icon-only button', () => {
    expect(findUnlabelledButtons('const a = <button onClick={f}><X /></button>;')).toEqual([1]);
    expect(findUnlabelledButtons('const a = <div onClick={f}>hi</div>;')).toEqual([1]);
  });

  it('accepts labelled buttons and text buttons', () => {
    expect(findUnlabelledButtons('const a = <button aria-label="Close"><X /></button>;')).toEqual([]);
    expect(findUnlabelledButtons('const a = <button title="Close"><X /></button>;')).toEqual([]);
    expect(findUnlabelledButtons('const a = <button>Save</button>;')).toEqual([]);
    expect(findUnlabelledButtons('const a = <ToolButton>{label}</ToolButton>;')).toEqual([]);
  });

  it('has no unlabelled icon-only buttons or unkeyed clickable div/span in frontend/src', () => {
    const problems: string[] = [];
    expect(Object.keys(SOURCES).length).toBeGreaterThan(50);
    for (const [file, source] of Object.entries(SOURCES)) {
      for (const line of findUnlabelledButtons(source, file)) {
        problems.push(`${file.replace('../', '')}:${line}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
