import type { AppConfig } from '../config.js';
import type { IntegrationDescriptor } from '../integrations/types.js';

/** What the startup summary prints about one integration: names only, never values. */
export interface StartupIntegrationLine {
  readonly slug: string;
  readonly name: string;
  readonly configured: boolean;
  /** configured = nothing missing; unconfigured = every variable unset; partial = a mix. */
  readonly state: 'configured' | 'partial' | 'unconfigured';
  /** Required variables that are unset, in declaration order. */
  readonly missing: readonly string[];
}

export interface StartupReport {
  readonly integrations: readonly StartupIntegrationLine[];
  /** Settings that are legal but risky or surprising for this deployment. */
  readonly warnings: readonly string[];
}

export function buildStartupReport(
  config: AppConfig,
  descriptors: readonly IntegrationDescriptor[],
): StartupReport {
  const integrations = descriptors.map((descriptor): StartupIntegrationLine => {
    const missing = descriptor.envKeys.filter((key) => config.readEnv(key) === '');
    const state =
      missing.length === 0 ? 'configured' : missing.length === descriptor.envKeys.length ? 'unconfigured' : 'partial';
    return {
      slug: descriptor.slug,
      name: descriptor.name,
      configured: missing.length === 0,
      state,
      missing,
    };
  });

  const warnings: string[] = [];
  if (config.readOnly) {
    warnings.push('READ_ONLY is on: background jobs are off and write requests are refused');
  }
  if (config.nodeEnv === 'production' && config.cookieSecureOverride === false) {
    warnings.push(
      'COOKIE_SECURE is false in production: session cookies are sent over plain HTTP. Serve Home Lobby over HTTPS and remove COOKIE_SECURE=false',
    );
  }
  return { integrations, warnings };
}

export interface StartupSummaryLine {
  readonly level: 'info' | 'warn';
  readonly message: string;
}

/** The condensed startup summary: names only, never values. */
export function startupSummaryLines(report: StartupReport): StartupSummaryLine[] {
  const lines: StartupSummaryLine[] = [];
  const namesIn = (state: StartupIntegrationLine['state']): string[] =>
    report.integrations.filter((line) => line.state === state).map((line) => line.name);

  const connected = namesIn('configured');
  if (connected.length > 0) {
    lines.push({ level: 'info', message: `Connected integrations: ${connected.join(', ')}` });
  }
  const available = namesIn('unconfigured');
  if (available.length > 0) {
    lines.push({ level: 'info', message: `Available but not set up: ${available.join(', ')}` });
  }
  for (const line of report.integrations) {
    if (line.state === 'partial') {
      lines.push({
        level: 'warn',
        message: `${line.name} is partly configured: set ${line.missing.join(', ')} or remove the others`,
      });
    }
  }
  for (const warning of report.warnings) {
    lines.push({ level: 'warn', message: warning });
  }
  return lines;
}
