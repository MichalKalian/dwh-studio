import { useCallback, useMemo } from 'react';
import { usePref } from './prefs.ts';

/**
 * Tables the user keeps at hand: the ones marked as favourite and the ones opened last. Kept in
 * this browser per model (by the folder and the name of the model), not in the model.
 */

const RECENT = 5;

const parse = (raw: string) => raw.split(',').filter(Boolean);

export function useQuickTables(storageLabel: string | undefined, modelName: string) {
  const key = `${storageLabel ?? ''}:${modelName}`;
  const [rawFavourites, setFavourites] = usePref(`tables.favourite.${key}`, '');
  const [rawRecent, setRecent] = usePref(`tables.recent.${key}`, '');
  const favourites = useMemo(() => parse(rawFavourites), [rawFavourites]);
  const recent = useMemo(() => parse(rawRecent), [rawRecent]);
  const toggleFavourite = useCallback(
    (uid: string) => setFavourites((favourites.includes(uid) ? favourites.filter((x) => x !== uid) : [...favourites, uid]).join(',')),
    [favourites, setFavourites],
  );
  /** Puts a table that was just opened to the front of the recent ones. */
  const visit = useCallback(
    (uid: string) => {
      if (recent[0] !== uid) setRecent([uid, ...recent.filter((x) => x !== uid)].slice(0, RECENT).join(','));
    },
    [recent, setRecent],
  );
  return { favourites, recent, toggleFavourite, visit };
}
