import { useEffect, useId, useState } from 'react';
import { Globe } from 'lucide-react';
import type { AccountPanelProps } from '../../../account/panels';
import { Field, Select, TextInput, useToast } from '../../ui';
import { fetchSeerrDiscoverPrefs, updateSeerrDiscoverPrefs } from '../../../services/accountApi';

const REGIONS: readonly string[] = [
  'US', 'GB', 'CA', 'AU', 'DE', 'FR', 'ES', 'IT', 'NL', 'SE', 'JP', 'KR', 'IN', 'BR', 'MX',
];
const LANGUAGES: readonly string[] = [
  'en', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'hi', 'pt', 'sv', 'nl', 'zh',
];


/** Region and language for the movies and shows discovery rows; loads and saves its own settings. */
export function SeerrDiscoveryPanel({ csrfToken }: AccountPanelProps): JSX.Element {
  const formId = useId().replace(/:/g, '');
  const toast = useToast();
  const [region, setRegion] = useState('');
  const [language, setLanguage] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchSeerrDiscoverPrefs()
      .then((prefs) => {
        if (cancelled) return;
        setRegion(prefs.region ?? '');
        setLanguage(prefs.originalLanguage ?? '');
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn('Seerr discovery prefs unavailable', err);
        setUnavailable(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSave = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!csrfToken) return;
    setSaving(true);
    try {
      const saved = await updateSeerrDiscoverPrefs(
        { region: region.trim() || null, originalLanguage: language.trim() || null },
        csrfToken,
      );
      setRegion(saved.region ?? '');
      setLanguage(saved.originalLanguage ?? '');
      toast.success('Saved');
    } catch (err) {
      console.warn('Failed to save Seerr discovery prefs', err);
      toast.error('Could not save discovery settings');
    } finally {
      setSaving(false);
    }
  };

  const languageOptions =
    language && !LANGUAGES.includes(language) ? [language, ...LANGUAGES] : LANGUAGES;

  return (
    <section className="rounded-card border border-line-subtle bg-surface p-4 xl:col-span-2">
      <form onSubmit={(e) => void handleSave(e)}>
        <fieldset className="space-y-3" disabled={!loaded || saving}>
          <legend className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            <Globe className="h-4 w-4 text-amber" aria-hidden="true" />
            Movies &amp; TV discovery
          </legend>
          {unavailable ? (
            <p className="text-xs text-ink-muted">
              Discovery settings are unavailable for your account.
            </p>
          ) : (
            <>
              <Field label="Region">
                <TextInput
                  name="seerrRegion"
                  type="text"
                  list={`${formId}-region-options`}
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="e.g. US or United States (blank for none)"
                />
              </Field>
              <datalist id={`${formId}-region-options`}>
                {REGIONS.map((code) => (
                  <option key={code} value={code} />
                ))}
              </datalist>
              <Field label="Original language">
                <Select
                  name="seerrOriginalLanguage"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="">None</option>
                  {languageOptions.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  className="rounded-ctl bg-amber px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </>
          )}
        </fieldset>
      </form>
    </section>
  );
}
