import { describe, expect, it } from 'vitest';
import { shouldCloseOnScroll } from '../OverflowMenu';

const open = { top: 100, left: 200 };

describe('shouldCloseOnScroll', () => {
  it('keeps the menu open when the trigger did not move', () => {
    expect(shouldCloseOnScroll(open, { top: 100, left: 200 }, false)).toBe(false);
  });
  it('tolerates sub-pixel and tiny shifts', () => {
    expect(shouldCloseOnScroll(open, { top: 103, left: 201 }, false)).toBe(false);
  });
  it('closes when the trigger moved vertically or horizontally', () => {
    expect(shouldCloseOnScroll(open, { top: 60, left: 200 }, false)).toBe(true);
    expect(shouldCloseOnScroll(open, { top: 100, left: 230 }, false)).toBe(true);
  });
  it('ignores scrolls inside the menu list', () => {
    expect(shouldCloseOnScroll(open, { top: 0, left: 0 }, true)).toBe(false);
  });
});
