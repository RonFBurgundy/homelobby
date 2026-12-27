import { describe, expect, it } from 'vitest';
import { genreKey } from '../genreKey';

describe('genreKey', () => {
  it('normalizes separators and case for Nu-Disco variants', () => {
    expect(genreKey('Nu-Disco')).toBe('nu disco');
    expect(genreKey('nu disco')).toBe('nu disco');
    expect(genreKey('nu_disco')).toBe('nu disco');
    expect(genreKey('  Nu - _ / Disco  ')).toBe('nu disco');
  });

  it('folds special Latin letters and slashes', () => {
    expect(genreKey('Ø/Black Metal')).toBe('o black metal');
    expect(genreKey('Straße')).toBe('strasse');
    expect(genreKey('Æther & Œuvre')).toBe('aether & oeuvre');
    expect(genreKey('Łódź Đorđe Þorn')).toBe('lodz dorde thorn');
  });

  it('strips combining diacritics via NFKD', () => {
    expect(genreKey('Café\u0301 Électro')).toBe('cafe electro');
  });
});
