import { scanSql } from './sqlrewrite.ts';

/**
 * A plain SQL formatter: keywords in upper case, one clause per line, one select item per line,
 * subqueries indented. It only changes white space and the case of keywords; if anything else
 * would change, the original text is returned.
 */

const KEYWORDS = new Set(
  `select distinct from where group by having order limit offset fetch union all except intersect minus with as on using join inner left right full outer cross natural
   and or not in is null like between exists case when then else end asc desc over partition rows range unbounded preceding following current row
   insert into values update set delete merge matched create table qualify lateral pivot unpivot true false any some top window filter within`
    .split(/\s+/)
    .filter(Boolean),
);

/** Words that start a new line at the indent of their query. */
const CLAUSES = new Set(['select', 'from', 'where', 'group', 'having', 'order', 'limit', 'offset', 'fetch', 'union', 'except', 'intersect', 'minus', 'qualify', 'window', 'with']);
const JOIN_STARTERS = new Set(['join', 'inner', 'left', 'right', 'full', 'cross', 'natural']);

interface Token {
  text: string;
  /** word = identifier, keyword or number; raw = string literal, quoted identifier or comment. */
  kind: 'word' | 'punct' | 'raw';
}

function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  for (const part of scanSql(sql)) {
    if (!part.code) {
      tokens.push({ text: part.text, kind: 'raw' });
      continue;
    }
    for (const m of part.text.matchAll(/[A-Za-z_@#$][\w$#@]*(?:\s*\.\s*(?:[A-Za-z_][\w$#]*|\*))*|\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|<>|<=|>=|!=|\|\||::|:=|=>|->>?|[^\s\w]/g)) {
      const text = m[0];
      tokens.push({ text: /^[A-Za-z_@#$\d]/.test(text) ? text.replace(/\s+/g, '') : text, kind: /^[A-Za-z_@#$\d]/.test(text) ? 'word' : 'punct' });
    }
  }
  return tokens;
}

/** What must not change: the tokens, ignoring white space and the case of keywords. */
const essence = (tokens: Token[]) => tokens.map((t) => (t.kind === 'word' && KEYWORDS.has(t.text.toLowerCase()) ? t.text.toLowerCase() : t.text)).join('\u0001');

export function formatSql(sql: string): string {
  const tokens = tokenize(sql);
  if (tokens.length === 0) return sql;
  const lines: string[] = [];
  let line = '';
  /** One entry per open parenthesis: whether it holds a subquery, and the indent inside it. */
  const parens: { query: boolean; indent: number; close: number }[] = [];
  let indent = 0;
  /** Clause the current position belongs to, per query level (to break lists and conditions). */
  const clauses: string[] = [''];
  let between = 0;
  let caseDepth = 0;

  const flush = () => {
    if (line.trim()) lines.push(line.replace(/\s+$/, ''));
    line = '';
  };
  const newLine = (extra = 0) => {
    flush();
    line = ' '.repeat(indent + extra);
  };
  const append = (text: string, space: boolean) => {
    line += (space && line.trim() ? ' ' : '') + text;
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    const lower = t.kind === 'word' ? t.text.toLowerCase() : '';
    const keyword = KEYWORDS.has(lower);
    const text = keyword ? t.text.toUpperCase() : t.text;
    const prevLower = prev?.kind === 'word' ? prev.text.toLowerCase() : '';
    const inQuery = parens.length === 0 || parens[parens.length - 1].query;
    const clause = clauses[clauses.length - 1];

    if (t.kind === 'raw') {
      if (t.text.startsWith('--')) {
        // A line comment ends its line: whatever follows starts a new one.
        append(t.text, true);
        newLine(clause === 'select' ? 2 : 0);
        continue;
      }
      append(t.text, prev?.text !== '(' && prev?.text !== '.');
      continue;
    }
    if (t.text === '(') {
      const query = next?.kind === 'word' && ['select', 'with'].includes(next.text.toLowerCase());
      // A function call has no space before its parenthesis; a keyword (IN, ON, AS, OVER…) has.
      append('(', !(prev?.kind === 'word' && !KEYWORDS.has(prevLower)) && prev?.text !== '(');
      // A subquery is indented from the line its parenthesis opens on, and closes under that line.
      const lead = line.length - line.trimStart().length;
      parens.push({ query, indent, close: lead });
      if (query) {
        indent = lead + 2;
        clauses.push('');
      }
      continue;
    }
    if (t.text === ')') {
      const open = parens.pop();
      if (open?.query) {
        indent = open.indent;
        clauses.pop();
        flush();
        line = ' '.repeat(open.close);
      }
      append(')', false);
      continue;
    }
    if (t.text === ',') {
      append(',', false);
      // Lists of a query (select items, tables, grouping) go one per line; function arguments stay inline.
      if (inQuery && ['select', 'from', 'group', 'order', 'with', 'set'].includes(clause)) newLine(2);
      continue;
    }
    if (t.text === ';') {
      append(';', false);
      flush();
      lines.push('');
      continue;
    }
    if (t.kind === 'punct') {
      append(t.text, t.text !== '.' && prev?.text !== '.' && prev?.text !== '(' && !(t.text === '::' || prev?.text === '::'));
      continue;
    }

    if (lower === 'case') caseDepth++;
    if (lower === 'end' && caseDepth > 0) caseDepth--;
    if (lower === 'between') between++;

    const startsJoin = JOIN_STARTERS.has(lower) && !(lower !== 'join' && !['join', 'outer', 'inner', 'left', 'right', 'full', 'cross', 'natural'].includes(next?.text.toLowerCase() ?? ''));
    const continuesJoin = ['inner', 'left', 'right', 'full', 'cross', 'natural', 'outer'].includes(prevLower);
    if (inQuery && caseDepth === 0 && CLAUSES.has(lower) && !(lower === 'with' && prevLower === 'within') && !((lower === 'order' || lower === 'group') && parens.length > 0 && !parens[parens.length - 1].query)) {
      if (!(lower === 'select' && (prev?.text === '(' || ['union', 'all', 'except', 'intersect', 'minus'].includes(prevLower)) && !line.trim())) newLine();
      clauses[clauses.length - 1] = lower;
      append(text, false);
      if (lower === 'select' && next && next.text.toLowerCase() !== 'distinct' && next.text.toLowerCase() !== 'top') newLine(2);
      continue;
    }
    if (inQuery && caseDepth === 0 && prevLower === 'distinct' && clause === 'select' && tokens[i - 2]?.text.toLowerCase() === 'select') newLine(2);
    if (inQuery && caseDepth === 0 && startsJoin && !continuesJoin) {
      newLine();
      clauses[clauses.length - 1] = 'join';
      append(text, false);
      continue;
    }
    if (inQuery && caseDepth === 0 && lower === 'on' && clause === 'join') {
      newLine(2);
      append(text, false);
      continue;
    }
    if (inQuery && caseDepth === 0 && (lower === 'and' || lower === 'or') && ['where', 'join', 'having', 'qualify'].includes(clause)) {
      if (lower === 'and' && between > 0) between--;
      else {
        newLine(2);
        append(text, false);
        continue;
      }
    }
    if (inQuery && caseDepth === 0 && lower === 'set' && prevLower !== 'data') clauses[clauses.length - 1] = 'set';
    append(text, prev?.text !== '(' && prev?.text !== '.' && prev?.text !== '::');
  }
  flush();
  const result = `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
  // Safety net: never hand back SQL whose tokens differ from the original.
  return essence(tokenize(result)) === essence(tokens) ? result : sql;
}
