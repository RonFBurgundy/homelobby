// @vitest-environment happy-dom
import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CreateEreaderDeviceRequest,
  EreaderDevice,
  UpdateEreaderDeviceRequest,
} from '@homelobby/shared';
import {
  createEreaderDevice,
  deleteEreaderDevice,
  sendBookToEreader,
  updateEreaderDevice,
} from '../../../../services';
import { renderWithProviders, stubFetch } from '../../../../test/dom';
import type { EreaderBookInfo } from '../../../../actions/adapters/books.adapter';
import { EreaderSendPanel } from '../../../../actions/renderers/EreaderSendPanel';
import { EreadersTab } from '../../../views/account/EreadersTab';
import { useToast } from '../../../ui';

const KINDLE: EreaderDevice = {
  id: 1,
  label: 'Paperwhite',
  email: 'reader@kindle.com',
  isDefault: true,
  createdAt: '2026-01-01T00:00:00Z',
};

const KOBO: EreaderDevice = {
  id: 2,
  label: 'Kobo Clara',
  email: 'clara@kobo.example.com',
  isDefault: false,
  createdAt: '2026-01-02T00:00:00Z',
};

const BOOK: EreaderBookInfo = {
  bookId: 42,
  title: 'Dune',
  authors: ['Frank Herbert'],
  format: 'epub',
};

function EreadersHarness({
  initialDevices,
  csrfToken = 'csrf-ereader',
}: {
  readonly initialDevices: readonly EreaderDevice[];
  readonly csrfToken?: string;
}): JSX.Element {
  const [devices, setDevices] = useState<readonly EreaderDevice[]>(initialDevices);
  const [saving, setSaving] = useState(false);

  const onAddDevice = async (input: CreateEreaderDeviceRequest): Promise<boolean> => {
    setSaving(true);
    try {
      const created = await createEreaderDevice(input, csrfToken);
      setDevices((prev) =>
        input.isDefault
          ? [...prev.map((d) => ({ ...d, isDefault: false })), created]
          : [...prev, created],
      );
      return true;
    } finally {
      setSaving(false);
    }
  };

  const onUpdateDevice = async (
    id: number,
    input: UpdateEreaderDeviceRequest,
  ): Promise<boolean> => {
    setSaving(true);
    try {
      const updated = await updateEreaderDevice(id, input, csrfToken);
      setDevices(updated.devices);
      return true;
    } finally {
      setSaving(false);
    }
  };

  const onRemoveDevice = async (id: number): Promise<boolean> => {
    setSaving(true);
    try {
      await deleteEreaderDevice(id, csrfToken);
      setDevices((prev) => prev.filter((d) => d.id !== id));
      return true;
    } finally {
      setSaving(false);
    }
  };

  return (
    <EreadersTab
      devices={devices}
      smtpConfigured
      saving={saving}
      onAddDevice={onAddDevice}
      onUpdateDevice={onUpdateDevice}
      onRemoveDevice={onRemoveDevice}
    />
  );
}

function SendPanelHarness({
  devices,
  book = BOOK,
  onClose,
}: {
  readonly devices: readonly EreaderDevice[];
  readonly book?: EreaderBookInfo;
  readonly onClose: () => void;
}): JSX.Element {
  const toast = useToast();
  return (
    <EreaderSendPanel
      book={book}
      panelId="send-panel-test"
      onClose={onClose}
      ctx={{
        csrfToken: 'csrf-send',
        navigate: vi.fn(),
        toast,
        ereaders: {
          smtpConfigured: true,
          devices,
          reload: vi.fn(async () => undefined),
          send: (bookId, input) => sendBookToEreader(bookId, input, 'csrf-send'),
        },
      }}
    />
  );
}

describe('EreadersTab and EreaderSendPanel interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('validates bad email on Add e-Reader without POSTing, then adds valid device via POST /api/books/ereaders', async () => {
    const { calls } = stubFetch({
      'POST /api/books/ereaders': (init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as CreateEreaderDeviceRequest;
        return {
          device: {
            id: 9,
            label: body.label,
            email: body.email,
            isDefault: Boolean(body.isDefault),
            createdAt: '2026-02-01T00:00:00Z',
          },
        };
      },
    });

    const { user } = renderWithProviders(<EreadersHarness initialDevices={[]} />);

    const addHeading = screen.getByText('Add Kindle / Kobo Device');
    const addSection = addHeading.closest('section');
    expect(addSection).not.toBeNull();
    const scoped = within(addSection!);

    await user.type(scoped.getByLabelText('Device label'), 'My Kindle');
    await user.type(scoped.getByLabelText('Send-to-Kindle / Device Email'), 'not-an-email');
    await user.click(scoped.getByRole('button', { name: 'Add e-Reader' }));

    const alert = await scoped.findByRole('alert');
    expect(alert.textContent).toContain('Enter a valid Send-to-Kindle or Kobo email address.');
    expect(calls).toHaveLength(0);

    // Fix the email, check "Set as default e-Reader", and submit
    const emailInput = scoped.getByLabelText('Send-to-Kindle / Device Email') as HTMLInputElement;
    await user.clear(emailInput);
    await user.type(emailInput, 'mykindle@kindle.com');
    await user.click(scoped.getByRole('checkbox', { name: 'Set as default e-Reader' }));
    await user.click(scoped.getByRole('button', { name: 'Add e-Reader' }));

    expect(await screen.findByText('My Kindle')).toBeTruthy();
    expect(screen.getByText('mykindle@kindle.com')).toBeTruthy();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.path).toBe('/api/books/ereaders');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      label: 'My Kindle',
      email: 'mykindle@kindle.com',
      isDefault: true,
    });
  });

  it('edits label/email and sets default via PUT /api/books/ereaders/:id', async () => {
    const { calls } = stubFetch({
      'PUT /api/books/ereaders/2': (init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as UpdateEreaderDeviceRequest;
        return {
          smtpConfigured: true,
          devices: [
            { ...KINDLE, isDefault: !body.isDefault },
            {
              ...KOBO,
              label: body.label ?? KOBO.label,
              email: body.email ?? KOBO.email,
              isDefault: Boolean(body.isDefault),
            },
          ],
        };
      },
    });

    const { user } = renderWithProviders(<EreadersHarness initialDevices={[KINDLE, KOBO]} />);

    await user.click(screen.getByRole('button', { name: 'Edit Kobo Clara' }));

    const editForm = document.querySelector('form[id$="-edit-2"]');
    expect(editForm).not.toBeNull();
    const scoped = within(editForm as HTMLElement);

    const labelInput = scoped.getByLabelText('Device label') as HTMLInputElement;
    const emailInput = scoped.getByLabelText('Send-to-Kindle / Device Email') as HTMLInputElement;
    await user.clear(labelInput);
    await user.type(labelInput, 'Kobo Libra');
    await user.clear(emailInput);
    await user.type(emailInput, 'libra@kobo.example.com');
    await user.click(scoped.getByRole('checkbox', { name: 'Set as default e-Reader' }));
    await user.click(scoped.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Kobo Libra')).toBeTruthy();
    expect(screen.getByText('libra@kobo.example.com')).toBeTruthy();

    const putCall = calls.find((c) => c.method === 'PUT' && c.path === '/api/books/ereaders/2');
    expect(putCall).toBeDefined();
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({
      label: 'Kobo Libra',
      email: 'libra@kobo.example.com',
      isDefault: true,
    });
  });

  it('deletes a device after two-tap confirmation via DELETE /api/books/ereaders/:id', async () => {
    const { calls } = stubFetch({
      'DELETE /api/books/ereaders/2': null,
    });

    const { user } = renderWithProviders(<EreadersHarness initialDevices={[KINDLE, KOBO]} />);

    await user.click(screen.getByRole('button', { name: 'Delete Kobo Clara' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    await waitFor(() => {
      expect(screen.queryByText('Kobo Clara')).toBeNull();
    });
    const delCall = calls.find((c) => c.method === 'DELETE' && c.path === '/api/books/ereaders/2');
    expect(delCall).toBeDefined();
    expect((delCall?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-ereader');
  });

  it('EreaderSendPanel: chooses device, POSTs /api/books/:bookId/send with format, shows success toast and closes', async () => {
    const onClose = vi.fn();
    const { calls } = stubFetch({
      'POST /api/books/42/send': {
        ok: true,
        sentTo: 'clara@kobo.example.com',
        deviceLabel: 'Kobo Clara',
        format: 'azw3',
      },
    });

    const { user } = renderWithProviders(
      <SendPanelHarness
        devices={[KINDLE, KOBO]}
        book={{ ...BOOK, format: 'azw3' }}
        onClose={onClose}
      />,
    );

    const koboRadio = screen.getByRole('radio', { name: /Kobo Clara/i }) as HTMLInputElement;
    await user.click(koboRadio);
    expect(koboRadio.checked).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Send to e-Reader' }));

    expect(await screen.findByText('Sent "Dune" to clara@kobo.example.com (AZW3).')).toBeTruthy();
    expect(onClose).toHaveBeenCalledTimes(1);

    const sendCall = calls.find((c) => c.method === 'POST' && c.path === '/api/books/42/send');
    expect(sendCall).toBeDefined();
    expect(JSON.parse(String(sendCall?.init?.body))).toEqual({
      format: 'azw3',
      deviceId: 2,
      title: 'Dune',
      authors: ['Frank Herbert'],
    });
  });

  it('EreaderSendPanel: server error shows error toast and inline alert, keeping panel open', async () => {
    const onClose = vi.fn();
    stubFetch({});
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        new Response(JSON.stringify({ error: 'SMTP relay unreachable' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const { user } = renderWithProviders(
      <SendPanelHarness devices={[KINDLE, KOBO]} onClose={onClose} />,
    );

    await user.click(screen.getByRole('button', { name: 'Send to e-Reader' }));

    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((el) => el.textContent?.includes('SMTP relay unreachable'))).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Send to e-Reader' })).toBeTruthy();
  });

  it('a blank-spaces label shows an error instead of silently ignoring Add', async () => {
    const { calls } = stubFetch({});
    const { user } = renderWithProviders(<EreadersHarness initialDevices={[]} />);

    await user.type(screen.getByLabelText('Device label'), '   ');
    await user.type(screen.getByLabelText('Send-to-Kindle / Device Email'), 'me@kindle.com');
    await user.click(screen.getByRole('button', { name: 'Add e-Reader' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Enter a device label (1\u201360 characters).',
    );
    expect(calls).toHaveLength(0);
  });

  it('edit validation and Cancel, delete Cancel, and the setup guide link send nothing', async () => {
    const { calls } = stubFetch({});
    const onOpenGuides = vi.fn();
    const { user } = renderWithProviders(
      <EreadersTab
        devices={[KINDLE]}
        smtpConfigured={false}
        saving={false}
        onAddDevice={vi.fn(async () => true)}
        onUpdateDevice={vi.fn(async () => true)}
        onRemoveDevice={vi.fn(async () => true)}
        onOpenGuides={onOpenGuides}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Edit Paperwhite' }));
    const form = within(document.querySelector<HTMLElement>('form[id$="-edit-1"]')!);
    const email = form.getByLabelText('Send-to-Kindle / Device Email');
    await user.clear(email);
    await user.type(email, 'nope');
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(form.getByRole('alert').textContent).toContain('valid Send-to-Kindle');
    await user.click(form.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Delete Paperwhite' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Delete Paperwhite' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'How do I set up my Kindle or Kobo?' }));
    expect(onOpenGuides).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
  });

  it('EreaderSendPanel with no devices: validates, then saves the device and sends to it', async () => {
    const onClose = vi.fn();
    const { calls } = stubFetch({
      'POST /api/books/ereaders': { device: KINDLE },
      'POST /api/books/42/send': {
        ok: true,
        sentTo: KINDLE.email,
        deviceLabel: KINDLE.label,
        format: 'epub',
      },
    });
    const { user } = renderWithProviders(<SendPanelHarness devices={[]} onClose={onClose} />);

    await user.type(screen.getByLabelText('Device label'), 'Paperwhite');
    await user.type(screen.getByLabelText('Send-to-Kindle / Device Email'), 'nope');
    await user.click(screen.getByRole('button', { name: 'Save & Send' }));
    expect(screen.getByRole('alert').textContent).toContain('valid Send-to-Kindle');
    expect(calls).toHaveLength(0);

    const email = screen.getByLabelText('Send-to-Kindle / Device Email');
    await user.clear(email);
    await user.type(email, KINDLE.email);
    await user.click(screen.getByRole('button', { name: 'Save & Send' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /api/books/ereaders',
      'POST /api/books/42/send',
    ]);
    expect(JSON.parse(String(calls[1]?.init?.body))).toMatchObject({ deviceId: 1, format: 'epub' });
  });

  it('EreaderSendPanel: disables controls while sending, and Cancel closes', async () => {
    const onClose = vi.fn();
    let release: (value: unknown) => void = () => undefined;
    stubFetch({
      'POST /api/books/42/send': () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    const { user } = renderWithProviders(<SendPanelHarness devices={[KINDLE, KOBO]} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Send to e-Reader' }));
    expect(screen.getByRole('button', { name: /Sending/ }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(true);

    release({ ok: true, sentTo: KINDLE.email, deviceLabel: KINDLE.label, format: 'epub' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });
});
