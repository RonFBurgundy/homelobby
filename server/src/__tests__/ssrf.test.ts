import { describe, expect, it } from 'vitest';
import { validateServiceUrl } from '../security/ssrf.js';

describe('validateServiceUrl', () => {
  it('allows LAN and HTTPS service URLs', () => {
    expect(validateServiceUrl('http://192.168.1.11:32400/identity').ok).toBe(true);
    expect(validateServiceUrl('https://seerr.homelobby.example/api/v1/status').ok).toBe(true);
    expect(validateServiceUrl('http://100.126.237.49:8181/api/v2').ok).toBe(true);
  });

  it('rejects non-HTTP schemes', () => {
    expect(validateServiceUrl('file:///etc/passwd').ok).toBe(false);
    expect(validateServiceUrl('gopher://127.0.0.1:6379').ok).toBe(false);
    expect(validateServiceUrl('ftp://192.168.1.10/media').ok).toBe(false);
  });

  it('rejects embedded credentials', () => {
    const res = validateServiceUrl('http://admin:secret@192.168.1.10:8080');
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('credentials');
  });

  it('blocks cloud metadata and link-local addresses', () => {
    expect(validateServiceUrl('http://169.254.169.254/latest/meta-data/').ok).toBe(false);
    expect(validateServiceUrl('http://metadata.google.internal/computeMetadata/v1/').ok).toBe(false);
    expect(validateServiceUrl('http://metadata.google.internal./computeMetadata/v1/').ok).toBe(false);
    expect(validateServiceUrl('http://metadata.goog./computeMetadata/v1/').ok).toBe(false);
    expect(validateServiceUrl('http://[fe80::1]/').ok).toBe(false);
    expect(validateServiceUrl('http://[fd00:ec2::254]/latest/meta-data/').ok).toBe(false);
    expect(validateServiceUrl('http://0.0.0.0:3001/').ok).toBe(false);
    expect(validateServiceUrl('http://[::ffff:169.254.169.254]/latest/meta-data/').ok).toBe(false);
    expect(validateServiceUrl('http://[::ffff:0.0.0.0]/').ok).toBe(false);
    expect(validateServiceUrl('http://[::169.254.169.254]/latest/meta-data/').ok).toBe(false);
  });
});
