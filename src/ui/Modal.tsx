import { useEffect, type ReactNode } from 'react';
import { diffHunks, diffLines, diffStats } from '../core/diff.ts';
import { t } from '../core/i18n.ts';

/** A dialog over the app; closes with Escape or a click outside. */
export function Modal({ title, onClose, wide, children }: { title?: ReactNode; onClose: () => void; wide?: boolean; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        {title && (
          <div className="modal-head">
            <h2>{title}</h2>
            <button className="modal-close" onClick={onClose} title={t('Zavřít (Esc)')}>
              ×
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

/** Changed lines of a text with a little context: removed lines in red, added in green. */
export function DiffView({ before, after }: { before: string; after: string }) {
  const hunks = diffHunks(diffLines(before, after));
  if (hunks.length === 0) return <p className="muted small">{t('Beze změny.')}</p>;
  return (
    <div className="diff">
      {hunks.map((hunk, i) => (
        <pre key={i}>
          {hunk.map((line, j) => (
            <div key={j} className={line.type}>
              <span className="sign">{line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}</span>
              {line.text || ' '}
            </div>
          ))}
        </pre>
      ))}
    </div>
  );
}

/** "+3 −1" for a pair of texts. */
export function DiffCount({ before, after }: { before: string; after: string }) {
  const { added, removed } = diffStats(diffLines(before, after));
  return (
    <span className="diff-count">
      {added > 0 && <span className="add">+{added}</span>} {removed > 0 && <span className="del">−{removed}</span>}
    </span>
  );
}
