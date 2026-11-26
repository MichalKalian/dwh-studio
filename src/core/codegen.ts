import type { Glossary, NamingConvention } from './types.ts';

export interface CodeResult {
  code: string;
  /** English words that were not found in the glossary. */
  unknownWords: string[];
  tooLong: boolean;
}

/** Splits an English name into lower-case words: "CustomerAccount id" → [customer, account, id]. */
export function splitWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

function singularCandidates(word: string): string[] {
  const out: string[] = [];
  if (word.endsWith('ies') && word.length > 4) out.push(word.slice(0, -3) + 'y');
  if (word.endsWith('es') && word.length > 3) out.push(word.slice(0, -2));
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 2) out.push(word.slice(0, -1));
  return out;
}

/** Pre-computed lookup of glossary terms keyed by their normalized word sequence. */
export class GlossaryIndex {
  private readonly byKey = new Map<string, string>();
  private readonly maxWords: number;

  constructor(glossary: Glossary) {
    let max = 1;
    for (const term of glossary.terms) {
      const words = splitWords(term.en);
      if (words.length === 0) continue;
      max = Math.max(max, words.length);
      const key = words.join(' ');
      if (!this.byKey.has(key)) this.byKey.set(key, term.abbr.toUpperCase());
    }
    this.maxWords = max;
  }

  private lookup(words: string[]): string | undefined {
    const exact = this.byKey.get(words.join(' '));
    if (exact) return exact;
    // Allow plural form of the last word ("Accounts" → "Account").
    const last = words[words.length - 1];
    for (const cand of singularCandidates(last)) {
      const hit = this.byKey.get([...words.slice(0, -1), cand].join(' '));
      if (hit) return hit;
    }
    return undefined;
  }

  /**
   * Greedy longest-match translation of an English name into a code.
   * "Customer Account Opening Date" → CUST_ACC_OPEN_DT (if "Customer Account" is not a term itself).
   */
  generate(name: string, naming: Pick<NamingConvention, 'separator' | 'maxLength'>): CodeResult {
    const words = splitWords(name);
    const parts: string[] = [];
    const unknownWords: string[] = [];
    let i = 0;
    while (i < words.length) {
      let matched = false;
      for (let len = Math.min(this.maxWords, words.length - i); len >= 1; len--) {
        const abbr = this.lookup(words.slice(i, i + len));
        if (abbr) {
          parts.push(abbr);
          i += len;
          matched = true;
          break;
        }
      }
      if (!matched) {
        unknownWords.push(words[i]);
        parts.push(words[i].toUpperCase());
        i += 1;
      }
    }
    const code = parts.join(naming.separator);
    return { code, unknownWords, tooLong: code.length > naming.maxLength };
  }
}

/**
 * Suggested abbreviation for a word that is not in the glossary: short words stay,
 * longer ones keep the first letter and the following consonants ("wallet" → WLLT).
 */
export function suggestAbbreviation(word: string): string {
  const upper = word.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (upper.length <= 4) return upper;
  return (upper[0] + upper.slice(1).replace(/[AEIOUY]/g, '')).slice(0, 5);
}
