import type { ModelStorage } from './yamlio.ts';
import { t } from './i18n.ts';

/**
 * The git branch of the folder the model is opened from, read from `.git/HEAD`. Works when the
 * folder is the root of a working copy; elsewhere (a subfolder, a worktree, no git) there is
 * nothing to read and no branch is shown.
 */

/** `ref: refs/heads/feature/x` → `feature/x`; a detached HEAD gives the short commit id. */
export function parseGitHead(text: string | undefined): string | undefined {
  const head = text?.trim();
  if (!head) return undefined;
  const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
  if (ref) return ref[1];
  return /^[0-9a-f]{40,64}$/i.test(head) ? t('{p0} (bez větve)', { p0: head.slice(0, 7) }) : undefined;
}

export async function gitBranch(storage: ModelStorage): Promise<string | undefined> {
  try {
    return parseGitHead(await storage.read('.git/HEAD'));
  } catch {
    return undefined;
  }
}
