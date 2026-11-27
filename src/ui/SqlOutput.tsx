import { useState } from 'react';
import type { Problem } from '../core/sqlgen.ts';
import type { SqlDialect } from '../core/types.ts';
import { SqlEditor } from './SqlEditor.tsx';
import { t } from '../core/i18n.ts';

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Clipboard API can be unavailable for a page opened from disk.
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

/** Offers a text as a file to download. */
export function downloadFile(fileName: string, content: string | Uint8Array, type = 'text/plain'): void {
  const url = URL.createObjectURL(new Blob([content as BlobPart], { type: typeof content === 'string' ? `${type};charset=utf-8` : type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

interface Props {
  sql: string;
  problems: Problem[];
  dialect: SqlDialect;
  /** Name of the downloaded file. */
  fileName: string;
  /** Shown instead of the SQL when there is none. */
  empty?: string;
}

/** Generated SQL: read-only, highlighted, with copy and download. */
export function SqlOutput({ sql, problems, dialect, fileName, empty }: Props) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="sql-output">
      {problems.length > 0 && (
        <ul className="issues">
          {problems.map((p, i) => (
            <li key={i} className={p.level}>
              {p.message}
            </li>
          ))}
        </ul>
      )}
      {sql ? (
        <>
          <div className="row sql-actions">
            <button
              onClick={() => {
                void copyText(sql).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? t('Zkopírováno ✓') : t('Kopírovat')}
            </button>
            <button onClick={() => downloadFile(fileName, sql)}>{t('Stáhnout')} {fileName}</button>
          </div>
          <SqlEditor value={sql} dialect={dialect} readOnly />
        </>
      ) : (
        <p className="muted small">{empty ?? t('SQL nelze vygenerovat.')}</p>
      )}
    </div>
  );
}
