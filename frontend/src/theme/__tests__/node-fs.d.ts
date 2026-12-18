// Minimal typing for the single fs call the theme guard needs (frontend has no @types/node).
declare module 'node:fs' {
  export function readFileSync(path: URL, encoding: 'utf8'): string;
}
