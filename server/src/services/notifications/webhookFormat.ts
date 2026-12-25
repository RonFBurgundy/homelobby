import type { WebhookFormat } from '@homelobby/shared';

export interface WebhookPayload {
  readonly source: string;
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  /** Absolute URL or null. */
  readonly link: string | null;
  readonly createdAt: string;
}

export interface FormattedWebhook {
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}\u2026`;
}

/** Header values must be single-line printable ASCII (no header injection, no throw). */
function headerSafe(text: string, max: number): string {
  return clip(text.replace(/[^\x20-\x7e]+/g, ' ').trim(), max);
}

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

/** Builds the request for one webhook flavour. Output is always well under 8 KB. */
export function formatWebhookRequest(
  format: WebhookFormat,
  payload: WebhookPayload,
): FormattedWebhook {
  const title = clip(payload.title, 200);
  const body = clip(payload.body, 1500);
  switch (format) {
    case 'discord':
      return {
        headers: JSON_HEADERS,
        body: JSON.stringify({
          content: title,
          allowed_mentions: { parse: [] },
          embeds: [
            {
              title,
              description: body,
              ...(payload.link ? { url: clip(payload.link, 500) } : {}),
            },
          ],
        }),
      };
    case 'slack': {
      const lines = [`*${title}*`, body];
      if (payload.link) lines.push(`<${clip(payload.link, 500)}>`);
      return { headers: JSON_HEADERS, body: JSON.stringify({ text: lines.join('\n') }) };
    }
    case 'ntfy': {
      const headers: Record<string, string> = {
        'Content-Type': 'text/plain; charset=utf-8',
        Title: headerSafe(title, 200),
      };
      if (payload.link) {
        const click = headerSafe(payload.link, 500);
        if (click.length > 0) headers['Click'] = click;
      }
      return { headers, body };
    }
    case 'json':
      return {
        headers: JSON_HEADERS,
        body: JSON.stringify({
          source: payload.source,
          kind: payload.kind,
          title,
          body,
          link: payload.link,
          createdAt: payload.createdAt,
        }),
      };
  }
}
