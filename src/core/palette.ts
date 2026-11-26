/**
 * Colours of table types and areas. The palette is deliberately muted: the colours tell objects
 * apart in a diagram without shouting. Models saved before format 10 carry the former saturated
 * defaults, which `calmColor` replaces on load; a colour the user picked themselves is left alone.
 */

/** Colours offered for a new area, in this order. */
export const AREA_COLORS = ['#3b5b8c', '#4a7c6f', '#6d5f96', '#a8773a', '#3f7d91', '#96597a', '#8a7d3c', '#64748b'];

export const FALLBACK_COLOR = '#64748b';
/** Link between a table and its historized table in a diagram. */
export const HISTORY_COLOR = '#5d5a8c';

const FORMER_DEFAULTS: Record<string, string> = {
  '#2563eb': '#3b5b8c',
  '#7c3aed': '#5d5a8c',
  '#16a34a': '#4a7c6f',
  '#ea580c': '#a8773a',
  '#dc2626': '#9a4f4f',
  '#a855f7': '#6d5f96',
  '#0891b2': '#3f7d91',
  '#db2777': '#96597a',
  '#ca8a04': '#8a7d3c',
};

/** The muted counterpart of a former default colour; any other colour unchanged. */
export function calmColor<T extends string | undefined>(color: T): T {
  return ((color && FORMER_DEFAULTS[color.toLowerCase()]) || color) as T;
}
