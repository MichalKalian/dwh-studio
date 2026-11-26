import { useMemo, useState } from 'react';
import type { Model } from '../core/types.ts';
import { CHECKS, countIssues, type Issue, type IssueLevel } from '../core/validate.ts';
import { UnknownWords } from './UnknownWords.tsx';
import type { ModelStore } from './useModelStore.ts';

export const LEVEL_LABEL: Record<IssueLevel, string> = { error: 'Chyba', warning: 'Varování', info: 'Doporučení' };
const LEVELS: IssueLevel[] = ['error', 'warning', 'info'];

interface Props {
  model: Model;
  store: ModelStore;
  issues: Issue[];
  onOpenTable: (code: string) => void;
  onOpenMapping: (id: string) => void;
}

/** All findings of the model checks, grouped by check, with switches for the checks themselves. */
export function ChecksView({ model, store, issues, onOpenTable, onOpenMapping }: Props) {
  const [levels, setLevels] = useState<Record<IssueLevel, boolean>>({ error: true, warning: true, info: true });
  const [open, setOpen] = useState<string>();
  const counts = countIssues(issues);
  const disabled = new Set(model.manifest.disabledChecks);
  const byRule = useMemo(() => {
    const map = new Map<string, Issue[]>();
    for (const i of issues) map.set(i.rule, [...(map.get(i.rule) ?? []), i]);
    return map;
  }, [issues]);

  const toggle = (id: string) => {
    const next = disabled.has(id) ? model.manifest.disabledChecks.filter((x) => x !== id) : [...model.manifest.disabledChecks, id];
    store.actions.setManifest({ ...model.manifest, disabledChecks: next });
  };

  const groups = [...new Set(CHECKS.map((c) => c.group))];

  return (
    <div className="page wide">
      <h2>Kontrola modelu</h2>
      <p className="muted">
        Chyby znamenají rozbitý model, varování pravděpodobnou chybu a doporučení to, co modelu chybí k úplnosti (popisy, klíče, mappingy).
        Varování a doporučení lze vypnout; nastavení se ukládá s modelem.
      </p>
      <div className="panel row">
        {LEVELS.map((l) => (
          <label key={l} className="inline check">
            <input type="checkbox" checked={levels[l]} onChange={(e) => setLevels({ ...levels, [l]: e.target.checked })} />
            <span className={`badge ${l === 'error' ? 'err' : l === 'warning' ? 'warn' : 'info'}`}>
              {LEVEL_LABEL[l]}: {counts[l]}
            </span>
          </label>
        ))}
        {issues.length === 0 && <span className="muted">Kontroly nic nenašly.</span>}
      </div>

      {groups.map((group) => {
        const checks = CHECKS.filter((c) => c.group === group && levels[c.level]);
        if (checks.length === 0) return null;
        return (
          <div key={group}>
            <h3>{group}</h3>
            <table className="grid compact checks">
              <tbody>
                {checks.map((c) => {
                  const found = byRule.get(c.id) ?? [];
                  const off = disabled.has(c.id);
                  const expanded = open === c.id && found.length > 0;
                  return [
                    <tr key={c.id} className={off ? 'off' : ''}>
                      <td className="check-switch">
                        {c.level === 'error' ? (
                          <input type="checkbox" checked disabled title="Chyby nelze vypnout" />
                        ) : (
                          <input type="checkbox" checked={!off} onChange={() => toggle(c.id)} title={off ? 'Zapnout kontrolu' : 'Vypnout kontrolu'} />
                        )}
                      </td>
                      <td className="check-level">
                        <span className={`badge ${c.level === 'error' ? 'err' : c.level === 'warning' ? 'warn' : 'info'}`}>{LEVEL_LABEL[c.level]}</span>
                      </td>
                      <td>
                        {found.length > 0 ? (
                          <button className="link plain" onClick={() => setOpen(expanded ? undefined : c.id)}>
                            {expanded ? '▾' : '▸'} {c.label}
                          </button>
                        ) : (
                          <span className="muted">{c.label}</span>
                        )}
                      </td>
                      <td className="check-count">{off ? <span className="muted small">vypnuto</span> : found.length > 0 ? <b>{found.length}</b> : <span className="muted">✓</span>}</td>
                    </tr>,
                    expanded && (
                      <tr key={`${c.id}-issues`}>
                        <td />
                        <td colSpan={3}>
                          <ul className="check-issues">
                            {found.map((i, n) => (
                              <li key={n}>
                                {i.table && (
                                  <button className="link" onClick={() => onOpenTable(i.table!)}>
                                    {i.table}
                                  </button>
                                )}
                                {i.mapping && (
                                  <button className="link" onClick={() => onOpenMapping(i.mapping!)}>
                                    {i.mapping}
                                  </button>
                                )}{' '}
                                {i.words ? i.message.split(':')[0] + '. ' : i.message}
                                {i.words && <UnknownWords words={i.words} model={model} store={store} label="" />}
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
