import { describe, expect, it } from 'vitest';
import { toComposeEnvironment, toDotEnv } from '../envSnippet';

describe('toDotEnv', () => {
  it('writes plain values bare', () => {
    expect(toDotEnv([{ name: 'A', value: 'http://10.0.0.1:5055/x_y-z@h' }])).toBe('A=http://10.0.0.1:5055/x_y-z@h');
  });
  it('single-quotes values with spaces, # and $ (no interpolation in single quotes)', () => {
    expect(toDotEnv([{ name: 'A', value: 'a b' }])).toBe("A='a b'");
    expect(toDotEnv([{ name: 'A', value: 'p#ss' }])).toBe("A='p#ss'");
    expect(toDotEnv([{ name: 'A', value: 'p$ss' }])).toBe("A='p$ss'");
    expect(toDotEnv([{ name: 'A', value: 'pässwörd' }])).toBe("A='pässwörd'");
  });
  it('double-quotes and escapes when the value contains a single quote', () => {
    expect(toDotEnv([{ name: 'A', value: `it's "$x" \\` }])).toBe('A="it\'s \\"\\$x\\" \\\\"');
  });
  it('skips empty values and joins lines', () => {
    expect(
      toDotEnv([
        { name: 'A', value: '' },
        { name: 'B', value: '1' },
        { name: 'C', value: '2' },
      ]),
    ).toBe('B=1\nC=2');
    expect(toDotEnv([])).toBe('');
  });
});

describe('toComposeEnvironment', () => {
  it('single-quotes every value, doubling quotes and dollar signs', () => {
    expect(
      toComposeEnvironment([
        { name: 'A', value: 'plain' },
        { name: 'B', value: "it's $HOME #x" },
        { name: 'C', value: '' },
        { name: 'D', value: 'ünï' },
      ]),
    ).toBe("environment:\n  A: 'plain'\n  B: 'it''s $$HOME #x'\n  D: 'ünï'");
  });
});
