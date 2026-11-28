import { Fragment, type ReactNode } from 'react';
import { t } from '../core/i18n.ts';

/**
 * `t` for a sentence that holds elements (a code, a link, a button): `{name}` in the text is
 * replaced by the node `params.name`. The sentence stays whole, so that a translation can put
 * its parts in the order of its own language.
 */
export function tj(text: string, params: Record<string, ReactNode>): ReactNode {
  return t(text)
    .split(/(\{\w+\})/)
    .map((part, i) => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1];
      return <Fragment key={i}>{name !== undefined && name in params ? params[name] : part}</Fragment>;
    });
}
