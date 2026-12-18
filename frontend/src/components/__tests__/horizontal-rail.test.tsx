import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const railStub = vi.hoisted(() => ({
  scrollBy: vi.fn(),
  current: null as null | { clientWidth: number; scrollBy: (opts: ScrollToOptions) => void },
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, useRef: () => railStub };
});

import { HorizontalRail } from '../ui/HorizontalRail';

interface ButtonProps {
  readonly 'aria-label'?: string;
  readonly onClick?: () => void;
  readonly children?: ReactNode;
}

function findButton(node: ReactNode, label: string): ButtonProps | null {
  if (!isValidElement(node)) {
    if (Array.isArray(node)) {
      for (const child of node as ReactNode[]) {
        const found = findButton(child, label);
        if (found) return found;
      }
    }
    return null;
  }
  const el = node as ReactElement<ButtonProps>;
  if (el.type === 'button' && el.props['aria-label'] === label) return el.props;
  return findButton(el.props.children, label);
}

describe('HorizontalRail native scrolling', () => {
  it('uses rail-scroll without mandatory snapping', () => {
    const html = renderToStaticMarkup(
      <HorizontalRail title="Albums">
        <div>Card</div>
      </HorizontalRail>,
    );
    expect(html).toContain('rail-scroll');
    expect(html).not.toContain('snap-mandatory');
    expect(html).not.toContain('scroll-smooth');
  });

  it('pages one viewport width with smooth scrolling from the arrow buttons', () => {
    railStub.scrollBy.mockClear();
    const track = { clientWidth: 640, scrollBy: railStub.scrollBy };
    railStub.current = track;
    const tree = HorizontalRail({ title: 'Albums', children: null });

    findButton(tree, 'Scroll Albums right')?.onClick?.();
    expect(railStub.scrollBy).toHaveBeenLastCalledWith({ left: 640, behavior: 'smooth' });

    findButton(tree, 'Scroll Albums left')?.onClick?.();
    expect(railStub.scrollBy).toHaveBeenLastCalledWith({ left: -640, behavior: 'smooth' });
  });
});
