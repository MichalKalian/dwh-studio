import { useEffect, useRef } from 'react';

/**
 * Commands run from the search (Ctrl+K) that belong to a view: "new table", "fit the diagram"…
 * The application switches to the view and fires the command; the view handles it once it is on
 * screen, so a command fired just before the view mounted still reaches it.
 */

/** A command of the application as the search lists it. */
export interface Command {
  /** Czech label marked with `tx`; translated when shown. */
  label: string;
  /** Its keyboard shortcut, if it has one. */
  keys?: string;
  run: () => void;
}

const listeners = new Set<(id: string) => boolean>();
let pending: string | undefined;

export function fireCommand(id: string): void {
  for (const l of listeners) if (l(id)) return;
  // Nobody took it: the view is not drawn yet. It gets a moment to pick it up, then the command lapses.
  pending = id;
  setTimeout(() => {
    if (pending === id) pending = undefined;
  }, 1000);
}

/** Handlers of the commands the view on screen takes. */
export function useCommands(handlers: Record<string, () => void>): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const run = (id: string) => {
      const handler = latest.current[id];
      handler?.();
      return !!handler;
    };
    if (pending && run(pending)) pending = undefined;
    listeners.add(run);
    return () => void listeners.delete(run);
  }, []);
}
