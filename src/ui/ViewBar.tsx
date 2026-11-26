import { createContext, useContext, type ReactNode } from 'react';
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
