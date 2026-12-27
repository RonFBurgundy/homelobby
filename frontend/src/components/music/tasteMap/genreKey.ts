/** Letters NFKD does not decompose into ASCII base characters. */
const LETTER_FOLD: Readonly<Record<string, string>> = {
  Ø: 'O',
  Æ: 'AE',
  Œ: 'OE',
  Đ: 'D',
  Ð: 'D',
  Ł: 'L',
  Þ: 'TH',
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  đ: 'd',
  ð: 'd',
  ł: 'l',
  þ: 'th',
  ß: 'ss',
};

/**
 * Canonical genre key matching the server's timeline map:
 * NFKD, strip combining marks, fold special Latin letters, lowercase,
 * turn `-`, `_`, `/` into spaces, collapse whitespace, and trim.
 */
export function genreKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ØÆŒĐÐŁÞøæœđðłþß]/g, (ch) => LETTER_FOLD[ch] ?? ch)
    .toLowerCase()
    .replace(/[-_/]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}
