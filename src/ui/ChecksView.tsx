import { useMemo, useState } from 'react';
import type { Model } from '../core/types.ts';
import { CHECKS, countIssues, type Issue, type IssueLevel } from '../core/validate.ts';
import { useFlag } from './prefs.ts';
import { UnknownWords } from './UnknownWords.tsx';
import type { ModelStore } from './useModelStore.ts';
import { ViewBar } from './ViewBar.tsx';
import { t, tx } from '../core/i18n.ts';

export const LEVEL_LABEL: Record<IssueLevel, string> = { error: tx('Chyba'), warning: tx('Varování'), info: tx('Doporučení') };
const LEVEL_PLURAL: Record<IssueLevel, string> = { error: tx('Chyby'), warning: tx('Varování'), info: tx('Doporučení') };
const LEVELS: IssueLevel[] = ['error', 'warning', 'info'];
const BADGE: Record<IssueLevel, string> = { error: 'err', warning: 'warn', info: 'info' };
const ORDER: Record<IssueLevel, number> = { error: 0, warning: 1, info: 2 };

interface Props {
  model: Model;
  store: ModelStore;
  issues: Issue[];
  onOpenTable: (code: string) => void;
  onOpenMapping: (id: string) => void;
}

/** One expandable row of the findings: a check, or a table / mapping with everything found in it. */
interface Finding {
  key: string;
  level: IssueLevel;
  label: string;
  /** Group of the check, or the kind of the object. */
  note: string;
  issues: Issue[];
  /** Check that can be switched off from the row. */
  check?: string;
  open?: () => void;
}

const worst = (issues: Issue[]): IssueLevel => issues.reduce<IssueLevel>((w, i) => (ORDER[i.level] < ORDER[w] ? i.level : w), 'info');

/**
 * Findings of the model checks first (only what was found, worst and most frequent on top, grouped by check
 * or by table / mapping), the catalog of all checks with their switches below, collapsed.
 */
export function ChecksView({ model, store, issues, onOpenTable, onOpenMapping }: Props) {
  const [levels, setLevels] = useState<Record<IssueLevel, boolean>>({ error: true, warning: true, info: true });
  const [byObject, setByObject] = useFlag('checks.byObject');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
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

  const findings = useMemo(() => {
    const shown = issues.filter((i) => levels[i.level]);
    const rows: Finding[] = [];
    if (byObject) {
      const map = new Map<string, Finding>();
      for (const i of shown) {
        const key = i.mapping ? `m:${i.mapping}` : i.table ? `t:${i.table}` : 'model';
        let row = map.get(key);
        if (!row) {
          row = i.mapping
            ? { key, level: 'info', label: i.mapping, note: 'mapping', issues: [], open: () => onOpenMapping(i.mapping!) }
            : i.table
              ? { key, level: 'info', label: i.table, note: 'tabulka', issues: [], open: () => onOpenTable(i.table!) }
              : { key, level: 'info', label: t('Celý model'), note: '', issues: [] };
          map.set(key, row);
        }
        row.issues.push(i);
      }
      for (const row of map.values()) {
        row.issues.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
        row.level = worst(row.issues);
        rows.push(row);
      }
    } else {
      for (const c of CHECKS) {
        const found = shown.filter((i) => i.rule === c.id);
        if (found.length) rows.push({ key: c.id, level: c.level, label: t(c.label), note: t(c.group), issues: found, check: c.level === 'error' ? undefined : c.id });
      }
    }
    return rows.sort((a, b) => ORDER[a.level] - ORDER[b.level] || b.issues.length - a.issues.length);
  }, [issues, levels, byObject, onOpenTable, onOpenMapping]);

  const flip = (key: string) => {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    setOpen(next);
  };
  const allOpen = findings.length > 0 && findings.every((f) => open.has(f.key));
  const groups = [...new Set(CHECKS.map((c) => c.group))];
  const offCount = CHECKS.filter((c) => disabled.has(c.id)).length;

  return (
    <div className="page wide">
      <h2>{t('Kontrola modelu')}</h2>
      <p className="muted">
        {t('Chyby znamenají rozbitý model, varování pravděpodobnou chybu a doporučení to, co modelu chybí k úplnosti (popisy, klíče, mappingy). Varování a doporučení lze vypnout; nastavení se ukládá s modelem.')}
      </p>
      <ViewBar className="findings-bar">
        {LEVELS.map((l) => (
          <button
            key={l}
            className={`level-filter ${BADGE[l]}${levels[l] ? ' on' : ''}`}
            onClick={() => setLevels({ ...levels, [l]: !levels[l] })}
            title={levels[l] ? t('Skrýt v nálezech') : t('Zobrazit v nálezech')}
            aria-pressed={levels[l]}
          >
            <b>{counts[l]}</b> {t(LEVEL_PLURAL[l])}
          </button>
        ))}
        <span className="segmented">
          <button className={byObject ? '' : 'active'} onClick={() => setByObject(false)}>
            {t('Podle kontroly')}
          </button>
          <button className={byObject ? 'active' : ''} onClick={() => setByObject(true)}>
            {t('Podle tabulky')}
          </button>
        </span>
      </ViewBar>
      <ViewBar align="right">
        {byRule.has('description_period') && (
          <button onClick={() => store.actions.stripDescriptionPeriods()} title={t('Popis je popisek, ne věta: odebere tečku na konci anglických i českých popisů tabulek, sloupců a standardních sloupců v typech tabulek')}>
            {t('Odebrat tečky z popisů')}
          </button>
        )}
        <button disabled={findings.length === 0} onClick={() => setOpen(allOpen ? new Set() : new Set(findings.map((f) => f.key)))}>
          {allOpen ? t('Sbalit vše') : t('Rozbalit vše')}
        </button>
      </ViewBar>

      {findings.length === 0 ? (
        <p className="muted">{issues.length === 0 ? t('✓ Kontroly nic nenašly.') : t('Ve zvolených úrovních nic není.')}</p>
      ) : (
        <div className="findings">
          {findings.map((f) => {
            const expanded = open.has(f.key);
            return (
              <div key={f.key} className="finding">
                <div className="finding-head">
                  <button className="link plain finding-toggle" onClick={() => flip(f.key)} aria-expanded={expanded}>
                    <span className="finding-arrow">{expanded ? '▾' : '▸'}</span>
                    <b className={`badge finding-count ${BADGE[f.level]}`} title={t(LEVEL_LABEL[f.level])}>
                      {f.issues.length}
                    </b>
                    <span className="finding-label">{f.label}</span>
                    {f.note && <span className="muted small">{f.note}</span>}
                  </button>
                  {f.open && (
                    <button className="link" onClick={f.open}>
                      {t('Otevřít')}
                    </button>
                  )}
                  {f.check && (
                    <button className="link" onClick={() => toggle(f.check!)} title={t('Vypnout tuto kontrolu pro celý model')}>
                      {t('Vypnout')}
                    </button>
                  )}
                </div>
                {expanded && (
                  <ul className="check-issues">
                    {f.issues.map((i, n) => (
                      <li key={n}>
                        {byObject ? (
                          <span className={`badge ${BADGE[i.level]}`}>{t(LEVEL_LABEL[i.level])}</span>
                        ) : (
                          <>
                            {i.table && (
                              <button className="link" onClick={() => onOpenTable(i.table!)}>
                                {i.table}
                              </button>
                            )}
                            {i.mapping && (
                              <button className="link" onClick={() => onOpenMapping(i.mapping!)}>
                                {i.mapping}
                              </button>
                            )}
                          </>
                        )}{' '}
                        {i.words ? i.message.split(':')[0] + '. ' : i.message}
                        {i.words && <UnknownWords words={i.words} model={model} store={store} label="" />}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}

      <details className="check-catalog">
        <summary>
          {offCount > 0 ? t('Všechny kontroly ({n}, vypnuté: {off})', { n: CHECKS.length, off: offCount }) : t('Všechny kontroly ({n})', { n: CHECKS.length })}
        </summary>
        {groups.map((group) => (
          <div key={group}>
            <h3>{t(group)}</h3>
            <table className="grid compact checks">
              <tbody>
                {CHECKS.filter((c) => c.group === group).map((c) => {
                  const found = byRule.get(c.id) ?? [];
                  const off = disabled.has(c.id);
                  return (
                    <tr key={c.id} className={off ? 'off' : ''}>
                      <td className="check-switch">
                        {c.level === 'error' ? (
                          <input type="checkbox" checked disabled title={t('Chyby nelze vypnout')} />
                        ) : (
                          <input type="checkbox" checked={!off} onChange={() => toggle(c.id)} title={off ? t('Zapnout kontrolu') : t('Vypnout kontrolu')} />
                        )}
                      </td>
                      <td className="check-level">
                        <span className={`badge ${BADGE[c.level]}`}>{t(LEVEL_LABEL[c.level])}</span>
                      </td>
                      <td className="check-count">{off ? <span className="muted small">{t('vypnuto')}</span> : found.length > 0 ? <b>{found.length}</b> : <span className="muted">✓</span>}</td>
                      <td>{t(c.label)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </details>
    </div>
  );
}
