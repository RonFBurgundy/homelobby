import type { MouseEvent, ReactNode } from 'react';
import { navigate, parseRoute } from '../navigation';

export type InlineNode =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'bold'; readonly text: string }
  | { readonly kind: 'italic'; readonly text: string }
  | { readonly kind: 'link'; readonly text: string; readonly href: string; readonly external: boolean };

export type BlockNode =
  | { readonly kind: 'paragraph'; readonly inline: InlineNode[] }
  | { readonly kind: 'list'; readonly items: InlineNode[][] };

const INTERNAL_LINK = /^#\/[A-Za-z0-9/_\-.?=&:%#]*$/;

export type LinkTarget =
  | { readonly external: false; readonly href: string }
  | { readonly external: true; readonly href: string };

/** Only `#/` app routes and https URLs become links; anything else renders as plain text. */
export function classifyLink(url: string): LinkTarget | null {
  if (INTERNAL_LINK.test(url)) return { external: false, href: url };
  if (url.startsWith('https://')) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && parsed.hostname.length > 0) {
        return { external: true, href: parsed.toString() };
      }
    } catch {
      return null;
    }
  }
  return null;
}

const INLINE_PATTERN = /\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/;

export function parseInline(input: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let rest = input;
  while (rest.length > 0) {
    const match = INLINE_PATTERN.exec(rest);
    if (!match) {
      nodes.push({ kind: 'text', text: rest });
      break;
    }
    if (match.index > 0) nodes.push({ kind: 'text', text: rest.slice(0, match.index) });
    const [, linkText, linkUrl, boldText, italicText] = match;
    if (linkText !== undefined && linkUrl !== undefined) {
      const target = classifyLink(linkUrl);
      nodes.push(
        target
          ? { kind: 'link', text: linkText, href: target.href, external: target.external }
          : { kind: 'text', text: linkText },
      );
    } else if (boldText !== undefined) {
      nodes.push({ kind: 'bold', text: boldText });
    } else if (italicText !== undefined) {
      nodes.push({ kind: 'italic', text: italicText });
    }
    rest = rest.slice(match.index + match[0].length);
  }
  return nodes;
}

export function parseLimitedMarkdown(text: string): BlockNode[] {
  const blocks: BlockNode[] = [];
  let paragraph: string[] = [];
  let list: InlineNode[][] = [];
  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      blocks.push({ kind: 'paragraph', inline: parseInline(paragraph.join(' ')) });
      paragraph = [];
    }
  };
  const flushList = (): void => {
    if (list.length > 0) {
      blocks.push({ kind: 'list', items: list });
      list = [];
    }
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) {
      flushParagraph();
      flushList();
    } else if (line.startsWith('- ')) {
      flushParagraph();
      list.push(parseInline(line.slice(2).trim()));
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  return blocks;
}

function handleInternalClick(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  event.preventDefault();
  navigate(parseRoute(href));
}

function renderInline(nodes: InlineNode[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case 'text':
        return node.text;
      case 'bold':
        return (
          <strong key={index} className="font-semibold text-white">
            {node.text}
          </strong>
        );
      case 'italic':
        return <em key={index}>{node.text}</em>;
      case 'link':
        return node.external ? (
          <a
            key={index}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-amber underline"
          >
            {node.text}
          </a>
        ) : (
          <a
            key={index}
            href={node.href}
            onClick={(event) => handleInternalClick(event, node.href)}
            className="text-amber underline"
          >
            {node.text}
          </a>
        );
    }
  });
}

/** Whitelist renderer: React escapes every string, so HTML in the source stays literal text. */
export function renderLimitedMarkdown(text: string): ReactNode {
  return parseLimitedMarkdown(text).map((block, index) =>
    block.kind === 'paragraph' ? (
      <p key={index} className="mt-1 first:mt-0">
        {renderInline(block.inline)}
      </p>
    ) : (
      <ul key={index} className="mt-1 list-disc space-y-0.5 pl-4 first:mt-0">
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>{renderInline(item)}</li>
        ))}
      </ul>
    ),
  );
}
