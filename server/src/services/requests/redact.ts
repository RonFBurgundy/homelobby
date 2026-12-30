/** An error's message with `key=value` style credentials removed, for logging. */
export function redactLogError(err: unknown): string {
  const message = err instanceof Error ? err.message : 'Unknown error';
  return message.replace(
    /(?:api[_-]?key|token|secret|password|authorization)=[^\s&;]+/gi,
    '[REDACTED]',
  );
}
