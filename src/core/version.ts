/** Compares two semantic versions ("1.2.3", optional leading "v"). Returns <0, 0 or >0. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export interface ReleaseInfo {
  version: string;
  name: string;
  notes: string;
  url: string;
  publishedAt?: string;
}

/** GitHub repository whose releases announce new versions of DWH Studio. */
export const UPDATE_REPOSITORY = 'MichalKalian/dwh-studio';

/**
 * Asks GitHub for the latest release. Returns it only when it is newer than
 * `currentVersion`; any network or access problem (offline, private repo,
 * firewall) is treated as "no update known".
 */
export async function checkForUpdate(
  currentVersion: string,
  fetchFn: typeof fetch = fetch,
  repository = UPDATE_REPOSITORY,
): Promise<ReleaseInfo | undefined> {
  try {
    const res = await fetchFn(`https://api.github.com/repos/${repository}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { tag_name?: string; name?: string; body?: string; html_url?: string; published_at?: string };
    if (!data.tag_name) return undefined;
    if (compareVersions(data.tag_name, currentVersion) <= 0) return undefined;
    return {
      version: String(data.tag_name).replace(/^v/i, '').slice(0, 40),
      name: String(data.name || data.tag_name).slice(0, 200),
      notes: String(data.body ?? '').slice(0, 20000),
      // The address becomes a link in the app: only a page of the repository on github.com is taken from the answer.
      url: typeof data.html_url === 'string' && data.html_url.startsWith(`https://github.com/${repository}/`) ? data.html_url : `https://github.com/${repository}/releases/latest`,
      publishedAt: data.published_at,
    };
  } catch {
    return undefined;
  }
}
