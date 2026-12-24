import type { LogLevel } from '../config.js';

/** Receives the JSON lines pino produces (redaction already applied) and prints one readable line each. */
export interface PrettyStream {
  write(line: string): void;
}

export interface PrettyStreamOptions {
  /** Minimum level the logger runs at; stack traces print for every level at debug or trace. */
  readonly logLevel?: LogLevel;
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  /** Colour the level label. Defaults to whether stdout is a terminal. */
  readonly color?: boolean;
}

const LEVEL_LABELS: Readonly<Record<number, string>> = {
  10: 'TRACE',
  20: 'DEBUG',
  30: 'INFO',
  40: 'WARN',
  50: 'ERROR',
  60: 'FATAL',
};

const LEVEL_COLORS: Readonly<Record<number, string>> = {
  10: '\u001b[90m',
  20: '\u001b[36m',
  30: '\u001b[32m',
  40: '\u001b[33m',
  50: '\u001b[31m',
  60: '\u001b[35m',
};
const COLOR_RESET = '\u001b[0m';

const DROPPED_KEYS = new Set(['pid', 'hostname', 'time', 'level', 'msg', 'component', 'reqId']);
const MAX_VALUE_LENGTH = 200;
const ERROR_LEVEL = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatTime(value: unknown): string {
  const date = typeof value === 'number' || typeof value === 'string' ? new Date(value) : new Date();
  const when = Number.isNaN(date.getTime()) ? new Date() : date;
  return (
    `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ` +
    `${pad(when.getHours())}:${pad(when.getMinutes())}:${pad(when.getSeconds())}`
  );
}

function truncate(text: string): string {
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH)}…` : text;
}

function formatValue(value: unknown): string {
  if (typeof value === 'string') {
    const text = truncate(value);
    return text === '' || /[\s"=]/.test(text) ? JSON.stringify(text) : text;
  }
  if (value === null || value === undefined) {
    return String(value);
  }
  if (typeof value === 'object') {
    return truncate(JSON.stringify(value) ?? '');
  }
  return truncate(String(value));
}

function formatError(err: unknown): { summary: string; stack: string | undefined } {
  if (isRecord(err)) {
    const type = typeof err['type'] === 'string' ? err['type'] : 'Error';
    const message = typeof err['message'] === 'string' ? err['message'] : '';
    const stack = typeof err['stack'] === 'string' ? err['stack'] : undefined;
    return { summary: truncate(`${type}: ${message}`), stack };
  }
  return { summary: formatValue(err), stack: undefined };
}

export function createPrettyStream(options: PrettyStreamOptions = {}): PrettyStream {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const color = options.color ?? Boolean(process.stdout.isTTY);
  const verbose = options.logLevel === 'debug' || options.logLevel === 'trace';

  return {
    write(raw: string): void {
      const line = raw.replace(/\r?\n$/, '');
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        // Not a pino line (a library wrote straight to the stream): pass it through untouched.
        stdout.write(`${line}\n`);
        return;
      }
      if (!isRecord(parsed)) {
        stdout.write(`${line}\n`);
        return;
      }

      const level = typeof parsed['level'] === 'number' ? parsed['level'] : 30;
      const label = (LEVEL_LABELS[level] ?? String(level)).padEnd(5, ' ');
      const shownLabel = color ? `${LEVEL_COLORS[level] ?? ''}${label}${COLOR_RESET}` : label;
      const parts: string[] = [formatTime(parsed['time']), shownLabel];
      if (typeof parsed['component'] === 'string' && parsed['component'] !== '') {
        parts.push(`[${parsed['component']}]`);
      }
      const msg = typeof parsed['msg'] === 'string' ? parsed['msg'] : '';
      if (msg !== '') {
        parts.push(msg);
      }

      let stack: string | undefined;
      const fields: string[] = [];
      for (const [key, value] of Object.entries(parsed)) {
        if (DROPPED_KEYS.has(key)) {
          continue;
        }
        if (key === 'err') {
          const formatted = formatError(value);
          fields.push(`err=${formatValue(formatted.summary)}`);
          stack = formatted.stack;
          continue;
        }
        fields.push(`${key}=${formatValue(value)}`);
      }

      let text = `${parts.join(' ')}${fields.length > 0 ? `  ${fields.join(' ')}` : ''}\n`;
      if (stack !== undefined && (level >= ERROR_LEVEL || verbose)) {
        text += `${stack
          .split('\n')
          .map((l) => `  ${l}`)
          .join('\n')}\n`;
      }
      (level >= ERROR_LEVEL ? stderr : stdout).write(text);
    },
  };
}
