import type { KeyboardEvent } from 'react';
import { t } from '../core/i18n.ts';
import { usePref } from './prefs.ts';

/**
 * What the lists of tables and mappings share: layers that fold away (remembered in this
 * browser per list) and moving through the items with the arrow keys.
 */

/** Codes of the folded layers of one list and a function that folds or unfolds a layer. */
export function useFolded(list: string): [Set<string>, (layer: string) => void] {
  const [raw, setRaw] = usePref(`folded.${list}`, '');
  const folded = new Set(raw.split(',').filter(Boolean));
  const toggle = (layer: string) => {
    const next = new Set(folded);
    if (next.has(layer)) next.delete(layer);
    else next.add(layer);
    setRaw([...next].join(','));
  };
  return [folded, toggle];
}

/** Heading of a layer in a list; a click folds its items away. */
export function LayerHeading({ layer, count, folded, onToggle }: { layer: { code: string; name: string }; count: number; folded: boolean; onToggle: () => void }) {
  return (
    <button className="layer" aria-expanded={!folded} title={`${layer.name} · ${folded ? t('rozbalit') : t('sbalit')}`} onClick={onToggle}>
      <span className="caret">{folded ? '▸' : '▾'}</span>
      {layer.code}
      {layer.name !== layer.code && <span className="layer-name"> {layer.name}</span>}
      <span className="layer-count">{count}</span>
    </button>
  );
}

/** Arrow up and down move to the neighbouring item of the list and open it. */
export function listKeyDown(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('.table-item')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at === -1) return;
  const next = items[at + (e.key === 'ArrowDown' ? 1 : -1)];
  e.preventDefault();
  if (!next) return;
  next.focus();
  next.click();
  next.scrollIntoView({ block: 'nearest' });
}
