import { useEffect, useRef } from 'react';
import { t, tx } from '../core/i18n.ts';
import { Modal } from './Modal.tsx';

/** True when the key was pressed in a field: plain letters and digits then belong to the text. */
export const isTyping = (e: KeyboardEvent): boolean => !!(e.target as Element | null)?.closest?.('input, textarea, select, .cm-editor, [contenteditable]');

/**
 * Keyboard shortcuts of the view that is on screen. Nothing fires while a dialog is open; the
 * dialog owns the keyboard.
 */
export function useKeys(handler: (e: KeyboardEvent) => void): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!document.querySelector('.modal-backdrop, .ask-dialog')) latest.current(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Every shortcut of the application, as listed in the help (? or F1). Add a new shortcut here as well. */
export const SHORTCUTS: { group: string; items: [keys: string, label: string][] }[] = [
  {
    group: tx('Všude'),
    items: [
      ['Ctrl+S', tx('Uložit model')],
      ['Ctrl+K', tx('Hledat v modelu (tabulky, sloupce, mappingy, pohledy) a spustit příkaz')],
      ['Ctrl+H', tx('Najít a nahradit')],
      ['Ctrl+Z · Ctrl+Shift+Z', tx('Zpět · znovu')],
      ['Alt+← · Alt+→', tx('Předchozí · další pohled')],
      ['Alt+1 … Alt+7', tx('Záložky v horní liště (Diagram, Tabulky, Mappingy…)')],
      ['Alt+B · Alt+H', tx('Skrýt nebo zobrazit seznam vlevo · horní lištu')],
      ['/', tx('Skočit do hledání nebo filtru v liště pohledu')],
      ['? · F1', tx('Tento přehled zkratek')],
      ['Esc', tx('Zavřít dialog')],
    ],
  },
  {
    group: tx('Tabulky a mappingy'),
    items: [
      ['↑ · ↓', tx('Předchozí · další položka seznamu vlevo')],
      ['Alt+N', tx('Nová tabulka · nový mapping')],
      ['Alt+I', tx('Import tabulek')],
      ['Alt+PageUp · Alt+PageDown', tx('Předchozí · další sekce tabulky (Sloupce, Vazby, Tok dat…)')],
    ],
  },
  {
    group: tx('Sloupce tabulky'),
    items: [
      ['Alt+C', tx('Nový sloupec: skočí do pole pro jeho název')],
      ['Enter · Shift+Enter', tx('Stejné pole o řádek níž · výš')],
      ['Alt+↑ · Alt+↓', tx('Posunout sloupec nahoru · dolů')],
      ['Alt+Delete', tx('Odebrat sloupec')],
    ],
  },
  {
    group: tx('Diagram'),
    items: [
      ['+ · −', tx('Přiblížit · oddálit')],
      ['0', tx('Přizpůsobit diagram oknu')],
      ['Enter', tx('Otevřít vybranou tabulku')],
      ['F', tx('Zobrazit jen tok dat vybraných tabulek')],
      ['Esc', tx('Zrušit výřez, jinak výběr')],
    ],
  },
];

/** On a Mac the Command key stands for Ctrl and Option for Alt. */
const forPlatform = (keys: string) => (/Mac|iPhone|iPad/.test(navigator.platform) ? keys.replace(/Ctrl/g, '⌘').replace(/Alt/g, '⌥') : keys);

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title={t('Klávesové zkratky')} onClose={onClose} wide>
      <div className="shortcuts">
        {SHORTCUTS.map((group) => (
          <section key={group.group}>
            <h3>{t(group.group)}</h3>
            <table>
              <tbody>
                {group.items.map(([keys, label]) => (
                  <tr key={keys + label}>
                    <td>
                      {forPlatform(keys)
                        .split(' · ')
                        .map((k, i) => (
                          <span key={k}>
                            {i > 0 && ' · '}
                            <kbd>{k}</kbd>
                          </span>
                        ))}
                    </td>
                    <td>{t(label)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </Modal>
  );
}
