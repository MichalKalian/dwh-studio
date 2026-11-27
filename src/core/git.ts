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

/** URL of the remote the folder is pushed to: `origin`, otherwise the first remote of `.git/config`. */
export function parseGitRemote(config: string | undefined): string | undefined {
  const remotes = new Map<string, string>();
  let section: string | undefined;
  for (const raw of (config ?? '').split('\n')) {
    const line = raw.trim();
    const head = /^\[remote\s+"([^"]+)"\]$/.exec(line);
    if (head) section = head[1];
    else if (line.startsWith('[')) section = undefined;
    else if (section) {
      const url = /^url\s*=\s*(.+)$/.exec(line);
      if (url && !remotes.has(section)) remotes.set(section, url[1].trim());
    }
  }
  return remotes.get('origin') ?? [...remotes.values()][0];
}

export async function gitRemote(storage: ModelStorage): Promise<string | undefined> {
  try {
    return parseGitRemote(await storage.read('.git/config'));
  } catch {
    return undefined;
  }
}

const segments = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/**
 * Address of the page that creates a pull request from a branch, for a repository on GitHub or on
 * Azure DevOps (https and ssh remotes). Other hosts, and anything that is not a branch, give undefined.
 */
export function pullRequestUrl(remote: string | undefined, branch: string | undefined): string | undefined {
  if (!remote || !branch || /[\s()]/.test(branch)) return undefined;
  const url = remote.trim().replace(/\.git$/, '');
  const github = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+)$/.exec(url);
  if (github) return `https://github.com/${github[1]}/${github[2]}/compare/${segments(branch)}?expand=1`;
  const create = (base: string) => `${base}/pullrequestcreate?sourceRef=${encodeURIComponent(branch)}`;
  const azure = /^https:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+)$/.exec(url) ?? /^(?:ssh:\/\/)?git@ssh\.dev\.azure\.com:v3\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(url);
  if (azure) return create(`https://dev.azure.com/${azure[1]}/${azure[2]}/_git/${azure[3]}`);
  // The older address of Azure DevOps; the repository named like its project has no project in the path.
  const vsts = /^https:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?(?:([^/]+)\/)?_git\/([^/]+)$/.exec(url);
  if (vsts) return create(`https://${vsts[1]}.visualstudio.com/${vsts[2] ?? vsts[3]}/_git/${vsts[3]}`);
  return undefined;
}
