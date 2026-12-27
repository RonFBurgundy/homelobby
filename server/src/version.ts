import { readFileSync } from 'node:fs';
import { z } from 'zod';

const PackageJsonSchema = z.object({
  version: z.string().min(1),
});

function loadAppVersion(): string {
  try {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
    const parsed = PackageJsonSchema.parse(JSON.parse(raw));
    return parsed.version;
  } catch {
    return '0.0.0';
  }
}

export const APP_VERSION = loadAppVersion();
