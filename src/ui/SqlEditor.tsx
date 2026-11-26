import { useEffect, useRef } from 'react';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { MSSQL, PLSQL, PostgreSQL, StandardSQL, sql, type SQLDialect } from '@codemirror/lang-sql';
import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers, placeholder as placeholderExt } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { SqlDialect } from '../core/types.ts';

/** Colours are CSS variables (see styles.css), so the same style serves the light and the dark theme. */
const HIGHLIGHT = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword], color: 'var(--sql-keyword)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--sql-string)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--sql-number)' },
  { tag: [tags.lineComment, tags.blockComment], color: 'var(--sql-comment)', fontStyle: 'italic' },
  { tag: [tags.typeName, tags.standard(tags.name)], color: 'var(--sql-type)' },
]);

/** Closest CodeMirror grammar for each supported dialect (keywords and quoting rules). */
const DIALECTS: Record<SqlDialect, SQLDialect> = {
  oracle: PLSQL,
  mssql: MSSQL,
  postgres: PostgreSQL,
  duckdb: PostgreSQL,
  snowflake: StandardSQL,
  databricks: StandardSQL,
};

/** Table name (optionally schema-qualified) → column names, offered by autocompletion. */
export type SqlSchema = Record<string, string[]>;

interface Props {
  value: string;
  onChange?: (value: string) => void;
  dialect: SqlDialect;
  schema?: SqlSchema;
  placeholder?: string;
  /** Shows generated SQL: no editing, no active line. */
  readOnly?: boolean;
}

/** SQL editor with syntax highlighting and completion of model tables and columns (CodeMirror 6). */
export function SqlEditor({ value, onChange, dialect, schema, placeholder, readOnly }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(undefined);
  const language = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const languageExt = () => sql({ dialect: DIALECTS[dialect] ?? StandardSQL, schema, upperCaseKeywords: true });

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          autocompletion(),
          ...(readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : [highlightActiveLine()]),
          syntaxHighlighting(HIGHLIGHT),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
          placeholderExt(placeholder ?? ''),
          language.current.of(languageExt()),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onChangeRef.current?.(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // The editor is created once; later changes are pushed by the effects below.
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: language.current.reconfigure(languageExt()) });
  }, [dialect, schema]);

  // Text changed from outside (generated skeleton, reload).
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  return <div className={`sql-editor ${readOnly ? 'read-only' : ''}`} ref={host} />;
}
