import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AdminFeatureItem } from '@homelobby/shared';
import { FeatureList } from '../../settings/FeaturesSection';
import {
  INITIAL_FEATURE_SWITCH_STATE,
  displayedEnabled,
  featureSwitchReducer,
  type FeatureSwitchAction,
  type FeatureSwitchState,
} from '../../settings/featureSwitchState';

function feature(id: string, over: Partial<AdminFeatureItem> = {}): AdminFeatureItem {
  return {
    id,
    label: `Label ${id}`,
    description: `About ${id}`,
    configured: true,
    enabled: true,
    ...over,
  };
}

function run(actions: readonly FeatureSwitchAction[], from = INITIAL_FEATURE_SWITCH_STATE): FeatureSwitchState {
  return actions.reduce(featureSwitchReducer, from);
}

function renderList(state: FeatureSwitchState, canSave = true): string {
  return renderToStaticMarkup(
    <FeatureList state={state} canSave={canSave} onToggle={() => undefined} onOpenConnections={() => undefined} />,
  );
}

const LIST = [
  feature('alpha'),
  feature('beta', { enabled: false }),
  feature('gamma', { configured: false }),
];

describe('FeatureList', () => {
  const html = renderList(run([{ type: 'loaded', features: LIST }]));

  it('renders one labelled switch per feature with its description', () => {
    expect(html.match(/role="switch"/g)).toHaveLength(3);
    expect(html).toContain('id="feature-label-alpha"');
    expect(html).toContain('aria-labelledby="feature-label-alpha"');
    expect(html).toContain('About alpha');
    expect(html).toContain('Turning a feature off hides it for everyone and blocks it on the server. Requests and history are kept.');
  });

  it('reflects enabled state in aria-checked', () => {
    const alpha = html.slice(html.indexOf('aria-labelledby="feature-label-alpha"') - 80);
    expect(alpha).toMatch(/aria-checked="true"[^>]*aria-labelledby="feature-label-alpha"/);
    expect(html).toMatch(/aria-checked="false"[^>]*aria-labelledby="feature-label-beta"/);
  });

  it('lists configured features first and unconfigured ones under Not set up', () => {
    const notSetUp = html.indexOf('>Not set up<');
    expect(notSetUp).toBeGreaterThan(html.indexOf('Label alpha'));
    expect(notSetUp).toBeGreaterThan(html.indexOf('Label beta'));
    expect(html.indexOf('Label gamma')).toBeGreaterThan(notSetUp);
  });

  it('disables the switch of an unconfigured feature, shows it off and offers See Connections', () => {
    const gamma = html.slice(html.indexOf('Label gamma'));
    expect(html).toMatch(/aria-checked="false"[^>]*aria-labelledby="feature-label-gamma"/);
    expect(html).toMatch(/aria-labelledby="feature-label-gamma" disabled=""/);
    expect(gamma).toContain('See connections');
    // Only the unconfigured row carries the shortcut.
    expect(html.match(/See connections/g)).toHaveLength(1);
  });

  it('keeps sizes and colours to the project tokens, with a 44 px switch target', () => {
    expect(html).toContain('h-11');
    expect(html).not.toContain('text-ink-primary');
  });

  it('disables every switch without a session token', () => {
    const noSave = renderList(run([{ type: 'loaded', features: [feature('alpha')] }]), false);
    expect(noSave).toMatch(/role="switch"[^>]*disabled=""/);
  });

  it('shows a failure message as an alert', () => {
    const failed = run([
      { type: 'loaded', features: LIST },
      { type: 'started', id: 'alpha', enabled: false, seq: 1 },
      { type: 'failed', id: 'alpha', message: 'Could not change that feature. boom' },
    ]);
    expect(renderList(failed)).toContain('role="alert"');
    expect(renderList(failed)).toContain('Could not change that feature. boom');
    expect(html).not.toContain('role="alert"');
  });

  it('says so when the server reports no features', () => {
    expect(renderList(run([{ type: 'loaded', features: [] }]))).toContain('does not report any features');
  });
});

describe('featureSwitchReducer', () => {
  const loaded = run([{ type: 'loaded', features: LIST }]);
  const alpha = (s: FeatureSwitchState): AdminFeatureItem => {
    const found = s.features?.find((f) => f.id === 'alpha');
    if (!found) throw new Error('alpha missing');
    return found;
  };

  it('shows the requested value while saving and marks only that switch busy', () => {
    const saving = run([{ type: 'started', id: 'alpha', enabled: false, seq: 1 }], loaded);
    expect(displayedEnabled(saving, alpha(saving))).toBe(false);
    const html = renderList(saving);
    expect(html.match(/aria-busy="true"/g)).toHaveLength(1);
    // Only alpha's switch is busy and disabled; beta stays usable.
    expect(html).toMatch(/aria-labelledby="feature-label-alpha" aria-busy="true" disabled=""/);
    expect(html).not.toMatch(/aria-labelledby="feature-label-beta"[^>]*disabled=""/);
  });

  it('applies the server list on success', () => {
    const next = [feature('alpha', { enabled: false }), LIST[1], LIST[2]].filter(
      (f): f is AdminFeatureItem => f !== undefined,
    );
    const done = run(
      [
        { type: 'started', id: 'alpha', enabled: false, seq: 1 },
        { type: 'succeeded', id: 'alpha', features: next },
      ],
      loaded,
    );
    expect(done.pending).toEqual({});
    expect(done.features).toEqual(next);
    expect(done.error).toBeNull();
  });

  it('returns the switch to its saved state on failure and records the error', () => {
    const failed = run(
      [
        { type: 'started', id: 'alpha', enabled: false, seq: 1 },
        { type: 'failed', id: 'alpha', message: 'nope' },
      ],
      loaded,
    );
    expect(displayedEnabled(failed, alpha(failed))).toBe(true);
    expect(failed.pending).toEqual({});
    expect(failed.error).toBe('nope');
  });

  it('clears the previous error when a new save starts', () => {
    const failed = run(
      [
        { type: 'started', id: 'alpha', enabled: false, seq: 1 },
        { type: 'failed', id: 'alpha', message: 'nope' },
        { type: 'started', id: 'beta', enabled: true, seq: 2 },
      ],
      loaded,
    );
    expect(failed.error).toBeNull();
  });

  it('keeps parallel saves of different features from overwriting each other', () => {
    // alpha is sent first, beta second; beta answers first, then alpha answers with a list
    // that was built before beta was switched.
    const betaDone = [feature('alpha'), feature('beta', { enabled: true }), LIST[2]];
    const alphaDone = [feature('alpha', { enabled: false }), feature('beta', { enabled: false }), LIST[2]];
    const state = run(
      [
        { type: 'started', id: 'alpha', enabled: false, seq: 1 },
        { type: 'started', id: 'beta', enabled: true, seq: 2 },
        { type: 'succeeded', id: 'beta', features: betaDone.filter((f): f is AdminFeatureItem => !!f) },
        { type: 'succeeded', id: 'alpha', features: alphaDone.filter((f): f is AdminFeatureItem => !!f) },
      ],
      loaded,
    );
    expect(state.pending).toEqual({});
    expect(state.features?.find((f) => f.id === 'beta')?.enabled).toBe(true);
    expect(state.features?.find((f) => f.id === 'alpha')?.enabled).toBe(false);
  });

  it('a failing save does not disturb a pending one', () => {
    const state = run(
      [
        { type: 'started', id: 'alpha', enabled: false, seq: 1 },
        { type: 'started', id: 'beta', enabled: true, seq: 2 },
        { type: 'failed', id: 'alpha', message: 'x' },
      ],
      loaded,
    );
    expect(Object.keys(state.pending)).toEqual(['beta']);
    const beta = state.features?.find((f) => f.id === 'beta');
    expect(beta && displayedEnabled(state, beta)).toBe(true);
  });

  it('never shows an unconfigured feature as on', () => {
    const gamma = LIST[2];
    expect(gamma && displayedEnabled(loaded, { ...gamma, enabled: true })).toBe(false);
  });
});
