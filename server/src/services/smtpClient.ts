import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import type { AppConfig } from '../config.js';

export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const SMTP_TIMEOUT_MS = 20_000;
const BASE64_LINE_LENGTH = 76;

export interface SmtpAttachmentEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly filename: string;
  readonly contentType: string;
  readonly buffer: Buffer;
}

export interface SmtpTextEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface SmtpMailer {
  readonly isConfigured: boolean;
  sendText(msg: SmtpTextEmail): Promise<void>;
  sendBookAttachment(msg: SmtpAttachmentEmail): Promise<void>;
}

interface SmtpResponse {
  readonly code: number;
  readonly lines: readonly string[];
  readonly text: string;
}

function validateAddress(addr: string, field: string): string {
  if (addr.length === 0 || /[\r\n\s<>]/.test(addr) || !addr.includes('@')) {
    throw new Error(`Invalid ${field} email address`);
  }
  return addr;
}

function sanitizeHeaderText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Header value safe for any SMTP server: CR/LF stripped, and non-ASCII text
 * RFC 2047 encoded (`=?UTF-8?B?...?=`), folded into words of at most 75 chars.
 */
function encodeHeaderText(value: string): string {
  const clean = sanitizeHeaderText(value);
  if (/^[\x20-\x7e]*$/.test(clean)) {
    return clean;
  }
  const MAX_WORD_BYTES = 45; // 60 base64 chars + 12 of framing = 72
  const words: string[] = [];
  let current = '';
  for (const char of clean) {
    if (current.length > 0 && Buffer.byteLength(current + char, 'utf8') > MAX_WORD_BYTES) {
      words.push(current);
      current = '';
    }
    current += char;
  }
  if (current.length > 0) {
    words.push(current);
  }
  return words
    .map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`)
    .join('\r\n ');
}

function sanitizeFilename(value: string): string {
  const cleaned = value.replace(/[\r\n"\\]+/g, '_').trim();
  return cleaned.length > 0 ? cleaned : 'book';
}

function sanitizeContentType(value: string): string {
  const cleaned = value.replace(/[\r\n;]+/g, '').trim();
  return cleaned.length > 0 ? cleaned : 'application/octet-stream';
}

function wrapBase64(buf: Buffer): string {
  const b64 = buf.toString('base64');
  if (b64.length === 0) {
    return '';
  }
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += BASE64_LINE_LENGTH) {
    chunks.push(b64.slice(i, i + BASE64_LINE_LENGTH));
  }
  return chunks.join('\r\n');
}

function redactAddresses(text: string, addresses: readonly string[]): string {
  let result = text;
  for (const address of addresses) {
    if (address.length === 0) continue;
    result = result.replace(new RegExp(address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[redacted]');
  }
  return result;
}

function redactSecret(text: string, secret: string): string {
  if (secret.length === 0) {
    return text;
  }
  return text.split(secret).join('[REDACTED]');
}

export function buildMimeBookMessage(from: string, msg: SmtpAttachmentEmail): string {
  const validFrom = validateAddress(from, 'from');
  const validTo = validateAddress(msg.to, 'to');

  if (msg.buffer.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new Error('Book attachment exceeds maximum 50 MB size limit');
  }

  const subject = encodeHeaderText(msg.subject);
  const filename = sanitizeFilename(msg.filename);
  const contentType = sanitizeContentType(msg.contentType);
  const boundary = `----=_Part_${crypto.randomBytes(16).toString('hex')}`;
  const domainPart = validFrom.split('@')[1] ?? 'localhost';
  const messageId = `<${crypto.randomUUID()}@${domainPart}>`;

  const headers = [
    `From: <${validFrom}>`,
    `To: <${validTo}>`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];

  const textPart = [
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(Buffer.from(msg.text, 'utf8')),
  ];

  const attachmentPart = [
    `--${boundary}`,
    `Content-Type: ${contentType}; name="${filename}"`,
    `Content-Disposition: attachment; filename="${filename}"`,
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(msg.buffer),
  ];

  return [
    ...headers,
    '',
    ...textPart,
    ...attachmentPart,
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

export function buildMimeTextMessage(from: string, msg: SmtpTextEmail): string {
  const validFrom = validateAddress(from, 'from');
  const validTo = validateAddress(msg.to, 'to');
  const domainPart = validFrom.split('@')[1] ?? 'localhost';
  const headers = [
    `From: <${validFrom}>`,
    `To: <${validTo}>`,
    `Subject: ${encodeHeaderText(msg.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domainPart}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
  ];
  return [...headers, '', wrapBase64(Buffer.from(msg.text, 'utf8')), ''].join('\r\n');
}

function dotStuffMessage(mime: string): string {
  const normalized = mime.replace(/\r\n|\r|\n/g, '\r\n');
  const stuffed = normalized.replace(/^\./gm, '..');
  return stuffed.endsWith('\r\n') ? `${stuffed}.\r\n` : `${stuffed}\r\n.\r\n`;
}

class SmtpConnection {
  private socket: net.Socket | tls.TLSSocket;
  private buffer = '';
  private currentLines: string[] = [];
  private pendingResolve: ((res: SmtpResponse) => void) | null = null;
  private pendingReject: ((err: Error) => void) | null = null;
  private closed = false;

  private readonly onData = (chunk: Buffer): void => {
    this.buffer += chunk.toString('utf8');
    this.processBuffer();
  };

  private readonly onError = (err: Error): void => {
    this.failPending(err);
  };

  private readonly onTimeout = (): void => {
    this.socket.destroy();
    this.failPending(new Error('SMTP connection timed out'));
  };

  private readonly onClose = (): void => {
    this.closed = true;
    this.failPending(new Error('SMTP connection closed unexpectedly'));
  };

  constructor(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket;
    this.attachListeners(socket);
  }

  private attachListeners(sock: net.Socket | tls.TLSSocket): void {
    sock.setTimeout(SMTP_TIMEOUT_MS);
    sock.on('data', this.onData);
    sock.on('error', this.onError);
    sock.on('timeout', this.onTimeout);
    sock.on('close', this.onClose);
  }

  private detachListeners(sock: net.Socket | tls.TLSSocket): void {
    sock.off('data', this.onData);
    sock.off('error', this.onError);
    sock.off('timeout', this.onTimeout);
    sock.off('close', this.onClose);
  }

  private failPending(err: Error): void {
    const reject = this.pendingReject;
    this.pendingResolve = null;
    this.pendingReject = null;
    if (reject) {
      reject(err);
    }
  }

  private processBuffer(): void {
    while (true) {
      const idx = this.buffer.indexOf('\n');
      if (idx === -1) {
        return;
      }
      const rawLine = this.buffer.slice(0, idx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(idx + 1);

      const match = /^(\d{3})([ -])(.*)$/.exec(rawLine);
      if (!match) {
        this.currentLines.push(rawLine);
        continue;
      }

      const codeStr = match[1];
      const separator = match[2];
      const text = match[3] ?? '';
      this.currentLines.push(text);

      if (separator === ' ') {
        const lines = this.currentLines;
        this.currentLines = [];
        const resolve = this.pendingResolve;
        this.pendingResolve = null;
        this.pendingReject = null;
        if (resolve) {
          resolve({
            code: Number.parseInt(codeStr ?? '0', 10),
            lines,
            text: lines.join(' '),
          });
        }
      }
    }
  }

  readResponse(): Promise<SmtpResponse> {
    if (this.closed) {
      return Promise.reject(new Error('SMTP connection is closed'));
    }
    return new Promise<SmtpResponse>((resolve, reject) => {
      this.pendingResolve = resolve;
      this.pendingReject = reject;
    });
  }

  async sendCommand(cmd: string, expectedCodes: readonly number[], secretToRedact = ''): Promise<SmtpResponse> {
    const responsePromise = this.readResponse();
    this.socket.write(`${cmd}\r\n`, 'utf8');
    const res = await responsePromise;
    if (!expectedCodes.includes(res.code)) {
      const safeText = redactSecret(res.text, secretToRedact);
      throw new Error(`SMTP command failed (${res.code}): ${safeText}`);
    }
    return res;
  }

  async sendDataPayload(payload: string, expectedCodes: readonly number[], secretToRedact = ''): Promise<SmtpResponse> {
    const responsePromise = this.readResponse();
    this.socket.write(payload, 'utf8');
    const res = await responsePromise;
    if (!expectedCodes.includes(res.code)) {
      const safeText = redactSecret(res.text, secretToRedact);
      throw new Error(`SMTP DATA failed (${res.code}): ${safeText}`);
    }
    return res;
  }

  async upgradeToTls(host: string): Promise<void> {
    this.detachListeners(this.socket);
    this.buffer = '';
    this.currentLines = [];

    const tlsSocket = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const sock = tls.connect(
        {
          socket: this.socket,
          servername: net.isIP(host) === 0 ? host : undefined,
        },
        () => {
          resolve(sock);
        },
      );
      sock.setTimeout(SMTP_TIMEOUT_MS);
      sock.once('error', reject);
      sock.once('timeout', () => {
        sock.destroy();
        reject(new Error('SMTP STARTTLS handshake timed out'));
      });
    });

    this.socket = tlsSocket;
    this.attachListeners(tlsSocket);
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.detachListeners(this.socket);
      this.socket.destroy();
    }
  }
}

async function openSocket(host: string, port: number, implicitTls: boolean): Promise<net.Socket | tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error): void => {
      reject(err);
    };

    if (implicitTls) {
      const sock = tls.connect(
        {
          host,
          port,
          servername: net.isIP(host) === 0 ? host : undefined,
        },
        () => {
          sock.off('error', onError);
          resolve(sock);
        },
      );
      sock.setTimeout(SMTP_TIMEOUT_MS);
      sock.once('error', onError);
      sock.once('timeout', () => {
        sock.destroy();
        reject(new Error('SMTP TLS connection timed out'));
      });
      return;
    }

    const sock = net.connect({ host, port }, () => {
      sock.off('error', onError);
      resolve(sock);
    });
    sock.setTimeout(SMTP_TIMEOUT_MS);
    sock.once('error', onError);
    sock.once('timeout', () => {
      sock.destroy();
      reject(new Error('SMTP connection timed out'));
    });
  });
}

function parseCapabilities(ehloRes: SmtpResponse): { supportsStartTls: boolean; authMethods: Set<string> } {
  let supportsStartTls = false;
  const authMethods = new Set<string>();

  for (const line of ehloRes.lines) {
    const upper = line.trim().toUpperCase();
    if (upper === 'STARTTLS') {
      supportsStartTls = true;
    } else if (upper.startsWith('AUTH ')) {
      for (const method of upper.slice(5).split(/\s+/)) {
        if (method.length > 0) {
          authMethods.add(method);
        }
      }
    }
  }

  return { supportsStartTls, authMethods };
}

async function authenticateSmtp(
  conn: SmtpConnection,
  user: string,
  pass: string,
  authMethods: Set<string>,
): Promise<void> {
  if (user.length === 0) {
    return;
  }

  const tryLogin = async (): Promise<void> => {
    await conn.sendCommand('AUTH LOGIN', [334], pass);
    await conn.sendCommand(Buffer.from(user, 'utf8').toString('base64'), [334], pass);
    await conn.sendCommand(Buffer.from(pass, 'utf8').toString('base64'), [235], pass);
  };

  if (authMethods.size > 0 && !authMethods.has('PLAIN') && authMethods.has('LOGIN')) {
    await tryLogin();
    return;
  }

  const plainToken = Buffer.from(`\0${user}\0${pass}`, 'utf8').toString('base64');
  const res = await conn.sendCommand(`AUTH PLAIN ${plainToken}`, [235, 502, 504], pass);
  if (res.code === 502 || res.code === 504) {
    await tryLogin();
  }
}

export function createSmtpMailer(config: AppConfig): SmtpMailer {
  const host = config.smtpHost.trim();
  const from = config.smtpFrom.trim();
  const isConfigured = host.length > 0 && from.length > 0;

  async function deliver(validTo: string, mimeMessage: string): Promise<void> {
    if (!isConfigured) {
      throw new Error('SMTP is not configured');
    }
    const validFrom = validateAddress(from, 'from');
    const stuffedPayload = dotStuffMessage(mimeMessage);

    const socket = await openSocket(host, config.smtpPort, config.smtpSecure);
    const conn = new SmtpConnection(socket);

    try {
      const greeting = await conn.readResponse();
      if (greeting.code !== 220) {
        throw new Error(`SMTP greeting rejected (${greeting.code}): ${redactSecret(greeting.text, config.smtpPass)}`);
      }

      const ehloDomain = validFrom.split('@')[1] ?? 'localhost';
      let ehloRes = await conn.sendCommand(`EHLO ${ehloDomain}`, [250], config.smtpPass);
      let caps = parseCapabilities(ehloRes);

      if (!config.smtpSecure && caps.supportsStartTls) {
        await conn.sendCommand('STARTTLS', [220], config.smtpPass);
        await conn.upgradeToTls(host);
        ehloRes = await conn.sendCommand(`EHLO ${ehloDomain}`, [250], config.smtpPass);
        caps = parseCapabilities(ehloRes);
      }

      await authenticateSmtp(conn, config.smtpUser, config.smtpPass, caps.authMethods);

      await conn.sendCommand(`MAIL FROM:<${validFrom}>`, [250], config.smtpPass);
      await conn.sendCommand(`RCPT TO:<${validTo}>`, [250, 251], config.smtpPass);
      await conn.sendCommand('DATA', [354], config.smtpPass);
      await conn.sendDataPayload(stuffedPayload, [250], config.smtpPass);

      try {
        await conn.sendCommand('QUIT', [221], config.smtpPass);
      } catch {
        // Some servers close immediately on QUIT
      }
    } catch (err) {
      if (err instanceof Error) {
        throw new Error(
          redactAddresses(redactSecret(err.message, config.smtpPass), [validTo, validFrom]),
        );
      }
      throw new Error('SMTP delivery failed');
    } finally {
      conn.close();
    }
  }

  return {
    isConfigured,
    async sendText(msg: SmtpTextEmail): Promise<void> {
      if (!isConfigured) {
        throw new Error('SMTP is not configured');
      }
      const validFrom = validateAddress(from, 'from');
      await deliver(validateAddress(msg.to, 'to'), buildMimeTextMessage(validFrom, msg));
    },
    async sendBookAttachment(msg: SmtpAttachmentEmail): Promise<void> {
      if (!isConfigured) {
        throw new Error('SMTP is not configured');
      }
      const validFrom = validateAddress(from, 'from');
      await deliver(validateAddress(msg.to, 'to'), buildMimeBookMessage(validFrom, msg));
    },
  };
}
