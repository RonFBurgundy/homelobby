import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Field, Select, TextArea, TextInput, fieldInputClass } from '../Field';

describe('fieldInputClass', () => {
  it('uses md height by default and lg on request', () => {
    expect(fieldInputClass()).toContain('h-10');
    expect(fieldInputClass({ size: 'lg' })).toContain('h-11');
  });

  it('swaps the border for the error token when invalid', () => {
    expect(fieldInputClass({ invalid: true })).toContain('border-status-error');
    expect(fieldInputClass()).not.toContain('border-status-error');
  });

  it('drops the fixed height for multi-line controls', () => {
    expect(fieldInputClass({ multiline: true })).not.toMatch(/\bh-1[01]\b/);
  });
});

describe('Field', () => {
  it('associates the label with the control via htmlFor and id', () => {
    const html = renderToStaticMarkup(
      <Field label="Name" htmlFor="svc-name">
        <TextInput name="name" />
      </Field>,
    );
    expect(html).toContain('for="svc-name"');
    expect(html).toContain('id="svc-name"');
    expect(html).not.toContain('aria-describedby');
  });

  it('wires hint and error through aria-describedby and marks the control invalid', () => {
    const html = renderToStaticMarkup(
      <Field label="URL" htmlFor="u" hint="Include the scheme" error="Required">
        <TextInput />
      </Field>,
    );
    expect(html).toContain('aria-describedby="u-hint u-error"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('id="u-hint"');
    expect(html).toContain('id="u-error"');
  });

  it('generates an id when htmlFor is omitted and works for Select and TextArea', () => {
    const html = renderToStaticMarkup(
      <>
        <Field label="Kind">
          <Select defaultValue="a">
            <option value="a">A</option>
          </Select>
        </Field>
        <Field label="Notes">
          <TextArea />
        </Field>
      </>,
    );
    expect(html).toMatch(/<label for="([^"]+)"[^>]*>Kind<\/label><select[^>]* id="\1"/);
    expect(html).toContain('<textarea');
  });

  it('appends caller classes after the canonical ones', () => {
    const html = renderToStaticMarkup(<TextInput size="lg" className="font-mono" />);
    expect(html).toContain('h-11');
    expect(html).toContain('font-mono');
  });
});
