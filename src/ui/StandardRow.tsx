import { t } from '../core/i18n.ts';

interface Props {
  /** How many standard columns the row stands for. */
  count: number;
  hidden: boolean;
  onToggle: (hidden: boolean) => void;
  colSpan: number;
  title: string;
}

/** The first, thin row of a grid of columns: a click folds the standard columns away or brings them back. */
export function StandardRow({ count, hidden, onToggle, colSpan, title }: Props) {
  if (count === 0) return null;
  return (
    <tr className="fold-row">
      <td colSpan={colSpan}>
        <button className="fold-toggle" aria-expanded={!hidden} title={title} onClick={() => onToggle(!hidden)}>
          <span className="arrow">{hidden ? '▸' : '▾'}</span> {t('Standardní sloupce')} <span className="count">{hidden ? t('({n} skryto, kliknutím zobrazíte)', { n: count }) : `(${count})`}</span>
        </button>
      </td>
    </tr>
  );
}
