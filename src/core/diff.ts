/** Line diff for showing what a change does to a file or to a piece of SQL. */

export interface DiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
}

/** Above this many cell comparisons the diff falls back to "all removed, all added". */
const MAX_CELLS = 6_000_000;

/** Lines of `before` and `after` as kept, removed and added lines (longest common subsequence). */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.replace(/\n$/, '').split('\n');
  const b = after === '' ? [] : after.replace(/\n$/, '').split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const head: DiffLine[] = a.slice(0, start).map((text) => ({ type: 'same', text }));
  const tail: DiffLine[] = a.slice(endA).map((text) => ({ type: 'same', text }));
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  const removed = (lines: string[]): DiffLine[] => lines.map((text) => ({ type: 'del', text }));
  const added = (lines: string[]): DiffLine[] => lines.map((text) => ({ type: 'add', text }));
  if (x.length * y.length > MAX_CELLS) return [...head, ...removed(x), ...added(y), ...tail];

  // lcs[i][j] = length of the longest common subsequence of x[i..] and y[j..]
  const width = y.length + 1;
  const lcs = new Uint32Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      lcs[i * width + j] = x[i] === y[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }
  const middle: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      middle.push({ type: 'same', text: x[i] });
      i++;
      j++;
    } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
      middle.push({ type: 'del', text: x[i++] });
    } else {
      middle.push({ type: 'add', text: y[j++] });
    }
  }
  return [...head, ...middle, ...removed(x.slice(i)), ...added(y.slice(j)), ...tail];
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  return { added: lines.filter((l) => l.type === 'add').length, removed: lines.filter((l) => l.type === 'del').length };
}

/** Changed lines with `context` unchanged lines around them; each hunk is one run of the diff. */
export function diffHunks(lines: DiffLine[], context = 2): DiffLine[][] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (l.type === 'same') return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });
  const hunks: DiffLine[][] = [];
  let current: DiffLine[] | undefined;
  lines.forEach((l, i) => {
    if (!keep[i]) {
      current = undefined;
      return;
    }
    if (!current) hunks.push((current = []));
    current.push(l);
  });
  return hunks;
}
