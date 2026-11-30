import { useCallback, useMemo, type PointerEvent as ReactPointerEvent } from 'react';
import { t } from '../core/i18n.ts';
import { usePref } from './prefs.ts';

/**
 * Widths the user sets by dragging: the list on the left and the columns of a grid. They are
 * preferences of this browser. While dragging the width is written straight to the element, so
 * that nothing re-renders; the preference is stored when the drag ends.
 */

/** Follows a horizontal drag that started with `e`; `move` gets the distance in pixels, `end` the last one. */
function drag(e: ReactPointerEvent, move: (dx: number) => void, end: (dx: number) => void): void {
  e.preventDefault();
  e.stopPropagation();
  const start = e.clientX;
  const onMove = (ev: PointerEvent) => move(ev.clientX - start);
  const onUp = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    document.body.classList.remove('resizing');
    end(ev.clientX - start);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  // Keeps the cursor and stops the text under it from being selected while the pointer is off the handle.
  document.body.classList.add('resizing');
}

export const SIDEBAR_WIDTH = { initial: 300, min: 180, max: 720 };

/** Width of the list on the left as stored; the application puts it on its root as `--side-w`. */
export function useSidebarWidth(): [number, (width: number | undefined) => void] {
  const [raw, setRaw] = usePref('sidebarWidth', '');
  const set = useCallback((width: number | undefined) => setRaw(width === undefined ? '' : String(Math.round(width))), [setRaw]);
  const stored = Number(raw);
  return [stored >= SIDEBAR_WIDTH.min && stored <= SIDEBAR_WIDTH.max ? stored : SIDEBAR_WIDTH.initial, set];
}

/** The right edge of a list on the left: dragging it sets the width of the list, a double click resets it. */
export function SideResizer() {
  const [, setWidth] = useSidebarWidth();
  return (
    <div
      className="side-resizer"
      role="separator"
      aria-orientation="vertical"
      title={t('Tažením změníte šířku seznamu, dvojklikem ji vrátíte')}
      onDoubleClick={() => setWidth(undefined)}
      onPointerDown={(e) => {
        const side = e.currentTarget.parentElement;
        const app = side?.closest<HTMLElement>('.app');
        if (!side || !app) return;
        const from = side.offsetWidth;
        const clamp = (dx: number) => Math.max(SIDEBAR_WIDTH.min, Math.min(SIDEBAR_WIDTH.max, from + dx));
        drag(
          e,
          (dx) => app.style.setProperty('--side-w', `${clamp(dx)}px`),
          (dx) => dx !== 0 && setWidth(clamp(dx)),
        );
      }}
    />
  );
}

const MIN_COLUMN = 60;

/** Widths of the columns of one grid (by a name of the column) and a function that sets or resets one. */
export function useColumnWidths(grid: string): [Record<string, number>, (column: string, width: number | undefined) => void] {
  const [raw, setRaw] = usePref(`widths.${grid}`, '');
  const widths = useMemo(() => {
    const out: Record<string, number> = {};
    for (const part of raw.split(',')) {
      const [column, width] = part.split(':');
      if (column && Number(width) >= MIN_COLUMN) out[column] = Number(width);
    }
    return out;
  }, [raw]);
  const set = useCallback(
    (column: string, width: number | undefined) => {
      const next = { ...widths };
      if (width === undefined) delete next[column];
      else next[column] = Math.round(width);
      setRaw(
        Object.entries(next)
          .map(([c, w]) => `${c}:${w}`)
          .join(','),
      );
    },
    [widths, setRaw],
  );
  return [widths, set];
}

/** The right edge of a heading of a grid (the table has a fixed layout): dragging it sets the width of the column. */
export function ColumnResizer({ onResize }: { onResize: (width: number | undefined) => void }) {
  return (
    <span
      className="col-resizer"
      title={t('Tažením změníte šířku sloupce, dvojklikem ji vrátíte')}
      onDoubleClick={() => onResize(undefined)}
      onPointerDown={(e) => {
        const th = e.currentTarget.closest('th');
        if (!th) return;
        const from = th.offsetWidth;
        const width = (dx: number) => Math.max(MIN_COLUMN, from + dx);
        drag(
          e,
          (dx) => {
            th.style.width = `${width(dx)}px`;
          },
          (dx) => dx !== 0 && onResize(width(dx)),
        );
      }}
    />
  );
}
