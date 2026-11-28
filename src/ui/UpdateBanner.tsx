import { tj } from './rich.tsx';
import { useEffect, useState } from 'react';
import { checkForUpdate, compareVersions, type ReleaseInfo } from '../core/version.ts';
import changelog from '../../CHANGELOG.md?raw';
import { t } from '../core/i18n.ts';

const SEEN_KEY = 'dwh-studio.lastSeenVersion';

/** localStorage may be unavailable (privacy settings, sandboxed or data: pages) – never let that break the app. */
const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* ignore */
    }
  },
};
const DISMISS_KEY = 'dwh-studio.dismissedUpdate';

/** Section of CHANGELOG.md for the given version ("## 0.1.0 …" up to the next "## "). */
function changelogFor(version: string): string {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => l.startsWith('## ') && l.includes(version));
  if (start === -1) return '';
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();
}

function Notes({ text }: { text: string }) {
  return (
    <ul className="notes">
      {text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith('-') || l.startsWith('*'))
        .map((l, i) => (
          <li key={i}>{l.replace(/^[-*]\s*/, '')}</li>
        ))}
    </ul>
  );
}

/**
 * Shows (1) a banner when GitHub has a newer release of DWH Studio and
 * (2) a one-time "What's new" dialog after the app itself was updated.
 */
export function UpdateBanner() {
  const [release, setRelease] = useState<ReleaseInfo>();
  const [whatsNew, setWhatsNew] = useState<string>();

  useEffect(() => {
    void checkForUpdate(__APP_VERSION__).then((r) => {
      if (r && store.get(DISMISS_KEY) !== r.version) setRelease(r);
    });
    const seen = store.get(SEEN_KEY);
    if (seen && compareVersions(__APP_VERSION__, seen) > 0) {
      const notes = changelogFor(__APP_VERSION__);
      if (notes) setWhatsNew(notes);
    }
    store.set(SEEN_KEY, __APP_VERSION__);
  }, []);

  return (
    <>
      {release && (
        <div className="update-banner">
          <span>
            {tj('{headline} ({name}). Používáte {current}.', { headline: <b>{t('K dispozici je nová verze DWH Studio {version}', { version: release.version })}</b>, name: release.name, current: __APP_VERSION__ })}
          </span>
          <details>
            <summary>{t('Co je nového')}</summary>
            <Notes text={release.notes} />
          </details>
          <a href={release.url} target="_blank" rel="noreferrer">
            {t('Stáhnout')}
          </a>
          <button
            onClick={() => {
              store.set(DISMISS_KEY, release.version);
              setRelease(undefined);
            }}
          >
            {t('Skrýt')}
          </button>
        </div>
      )}
      {whatsNew && (
        <div className="modal-backdrop" onClick={() => setWhatsNew(undefined)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{t('Co je nového ve verzi {version}', { version: __APP_VERSION__ })}</h2>
            <Notes text={whatsNew} />
            <button className="primary" onClick={() => setWhatsNew(undefined)}>
              {t('Rozumím')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
