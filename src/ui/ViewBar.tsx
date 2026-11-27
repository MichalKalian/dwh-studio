import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * One rule for the whole app: a view is controlled from the bar under the tabs (filters and
 * options on the left, actions on the right); a panel on the left only lists objects to pick.
 * The bar belongs to `App` (it also holds the sub-tabs); a view puts its controls into it with
 * `ViewBar`, from whichever of its components owns their state.
 */
export const BarSlot = createContext<HTMLElement | null>(null);

interface Props {
  children: ReactNode;
  /** `right` = actions (new, import, save…), pushed to the right end of the bar. */
  align?: 'left' | 'right';
  /** `wide` class = a row of its own under the other controls (a form opened from the bar). */
  className?: string;
}

export function ViewBar({ children, align = 'left', className = '' }: Props) {
  const slot = useContext(BarSlot);
  return slot ? createPortal(<div className={`view-tools ${align === 'right' ? 'right' : ''} ${className}`}>{children}</div>, slot) : null;
}

/**
 * A button of the bar that opens a small panel under it: options that are set once in a while
 * (how a view looks) live there, so that the bar itself stays one row of selects and buttons.
 * The panel closes with Escape or a click elsewhere; its controls stay in the page while closed.
 */
export function BarMenu({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="bar-menu" ref={root}>
      <button className={open ? 'active-toggle' : ''} aria-expanded={open} title={title} onClick={() => setOpen(!open)}>
        {label} ▾
      </button>
      <div className="bar-menu-panel" hidden={!open}>
        {children}
      </div>
    </div>
  );
}
