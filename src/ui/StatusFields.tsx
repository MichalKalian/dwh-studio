import { WORK_STATUSES, type WorkStatus } from '../core/types.ts';
import { t } from '../core/i18n.ts';

/** Status and working note of a table or a mapping (two cells of a form grid). */
export function StatusFields({ status, note, onChange }: { status?: WorkStatus; note?: string; onChange: (patch: { status?: WorkStatus; note?: string }) => void }) {
  return (
    <>
      <label>
        {t('Stav')}
        <select value={status ?? ''} onChange={(e) => onChange({ status: (e.target.value || undefined) as WorkStatus | undefined, note })}>
          <option value="">{t('— bez stavu —')}</option>
          {WORK_STATUSES.map((s) => (
            <option key={s.id} value={s.id}>
              {t(s.label)}
            </option>
          ))}
        </select>
      </label>
      <label className="span2">
        {t('Poznámka pro tým')}
        <input value={note ?? ''} placeholder={t('Co zbývá udělat, na co si dát pozor…')} onChange={(e) => onChange({ status, note: e.target.value || undefined })} />
      </label>
    </>
  );
}

/** Small coloured dot of a status in a list. */
export function StatusDot({ status }: { status?: WorkStatus }) {
  if (!status) return null;
  return <span className={`status-dot ${status}`} title={t(WORK_STATUSES.find((s) => s.id === status)?.label ?? '')} />;
}

/** Filter of a list by status. */
export function StatusFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} title={t('Filtr podle stavu rozpracovanosti')}>
      <option value="">{t('Všechny stavy')}</option>
      {WORK_STATUSES.map((s) => (
        <option key={s.id} value={s.id}>
          {t(s.label)}
        </option>
      ))}
      <option value="none">{t('Bez stavu')}</option>
    </select>
  );
}

export const matchesStatus = (status: WorkStatus | undefined, filter: string) => !filter || (filter === 'none' ? !status : status === filter);
