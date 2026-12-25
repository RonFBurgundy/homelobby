import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SettingsCard } from '../SettingsCard';
import { ToggleRow } from '../ToggleRow';

describe('SettingsCard', () => {
  it('labels the section by its h2 heading', () => {
    const html = renderToStaticMarkup(
      <SettingsCard title="Alerts" icon={<svg data-icon="x" />}>
        body
      </SettingsCard>,
    );
    const headingId = /<h2 id="([^"]+)"/.exec(html)?.[1];
    expect(headingId).toBeTruthy();
    expect(html).toContain(`aria-labelledby="${headingId}"`);
    expect(html).toContain('data-icon="x"');
    expect(html).toContain('border-line-subtle bg-surface p-4');
  });

  it('renders description, actions and extra classes', () => {
    const html = renderToStaticMarkup(
      <SettingsCard title="T" description="Helpful" actions={<button type="button">Go</button>} className="xl:col-span-2" id="card">
        x
      </SettingsCard>,
    );
    expect(html).toContain('Helpful');
    expect(html).toContain('<button type="button">Go</button>');
    expect(html).toContain('xl:col-span-2');
    expect(html).toContain('id="card"');
  });
});

describe('ToggleRow', () => {
  it('associates the label with the checkbox', () => {
    const html = renderToStaticMarkup(<ToggleRow id="t1" name="n" label="Email" checked onChange={() => undefined} />);
    expect(html).toContain('for="t1"');
    expect(html).toContain('id="t1"');
    expect(html).toContain('name="n"');
    expect(html).toContain('checked=""');
    expect(html).toContain('Email');
  });

  it('wires aria-describedby only when a description is given', () => {
    const withDesc = renderToStaticMarkup(
      <ToggleRow id="t2" label="L" description="Why" checked={false} onChange={() => undefined} />,
    );
    expect(withDesc).toContain('aria-describedby="t2-description"');
    expect(withDesc).toContain('id="t2-description"');
    const without = renderToStaticMarkup(<ToggleRow id="t3" label="L" checked={false} onChange={() => undefined} />);
    expect(without).not.toContain('aria-describedby');
  });

  it('reflects the disabled state and generates an id when none is given', () => {
    const html = renderToStaticMarkup(<ToggleRow label="L" checked={false} disabled onChange={() => undefined} />);
    expect(html).toContain('disabled=""');
    expect(html).toMatch(/for="([^"]+)"/);
  });
});
