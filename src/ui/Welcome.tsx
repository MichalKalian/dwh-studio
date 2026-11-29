import { useEffect, useState } from 'react';
import { createExampleModel, createLargeExample } from '../core/example.ts';
import { createNewModel } from '../core/newModel.ts';
import { hasModel } from '../core/yamlio.ts';
import { DEFAULT_TEXTS } from '../defaults/index.ts';
import { FolderStorage, ensurePermission, isFolderAccessSupported, lastFolder, pickFolder, rememberFolder } from '../storage/folderStorage.ts';
import { MemoryStorage } from '../storage/memoryStorage.ts';
import { t } from '../core/i18n.ts';
import type { ModelStore } from './useModelStore.ts';

export function Welcome({ store, onError }: { store: ModelStore; onError: (e: unknown) => void }) {
  const supported = isFolderAccessSupported();
  const [last, setLast] = useState<FileSystemDirectoryHandle>();
  const [pending, setPending] = useState<FolderStorage>();
  const [newName, setNewName] = useState('');

  useEffect(() => {
    if (supported) void lastFolder().then(setLast);
  }, [supported]);

  async function openHandle(handle: FileSystemDirectoryHandle) {
    if (!(await ensurePermission(handle))) throw new Error(t('Bez oprávnění k zápisu do složky nelze model otevřít.'));
    const storage = new FolderStorage(handle);
    await rememberFolder(handle);
    if (await hasModel(storage)) {
      await store.open(storage);
    } else {
      setNewName(handle.name);
      setPending(storage);
    }
  }

  const run = (fn: () => Promise<void>) => () => {
    fn().catch((e: unknown) => {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      onError(e);
    });
  };

  if (pending) {
    return (
      <div className="welcome">
        <div className="card">
          <h2>{t('Nový model ve složce „{folder}“', { folder: pending.label })}</h2>
          <p>{t('Složka zatím neobsahuje dwh-model.yaml. Vytvořím v ní nový model s výchozími standardy typů tabulek a glosářem (bankovnictví, pojišťovnictví, energetika).')}</p>
          <label>
            {t('Název modelu')}
            <input value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
          </label>
          <div className="row">
            <button className="primary" disabled={!newName.trim()} onClick={run(() => store.create(pending, createNewModel(newName.trim(), DEFAULT_TEXTS)))}>
              {t('Vytvořit model')}
            </button>
            <button onClick={() => setPending(undefined)}>{t('Zpět')}</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="welcome">
      <div className="card">
        <h1>DWH Studio</h1>
        <p className="muted">{t('Modelování datového skladu: tabulky podle standardů, oblasti, glosář a mapování. Model se ukládá do YAML ve vašem git repozitáři.')}</p>
        {supported ? (
          <>
            <div className="row">
              <button className="primary" onClick={run(async () => openHandle(await pickFolder()))}>
                {t('Otevřít složku s modelem…')}
              </button>
              {last && <button onClick={run(() => openHandle(last))}>{t('Znovu otevřít „{folder}“', { folder: last.name })}</button>}
            </div>
            <p className="hint">{t('Vyberte složku v klonu repozitáře s modelem (nebo prázdnou složku pro nový model). Větev přepnete běžně v gitu a model pak znovu načtete.')}</p>
          </>
        ) : (
          <p className="warning">{t('Tento prohlížeč neumí ukládat do lokální složky. Pro práci s modelem použijte Microsoft Edge nebo Google Chrome. Níže si můžete vyzkoušet demo.')}</p>
        )}
        <hr />
        <div className="row">
          <button onClick={run(() => store.create(new MemoryStorage(), createExampleModel(DEFAULT_TEXTS)))}>{t('Vyzkoušet demo model (neukládá se)')}</button>
          <button
            title={t('Ukázkový model čtyřikrát (banka, pojišťovna, hypotéky, úvěry): 104 tabulek, 60 mappingů, 24 oblastí. K vyzkoušení práce s velkým modelem; neukládá se.')}
            onClick={run(() => store.create(new MemoryStorage(), createLargeExample(DEFAULT_TEXTS)))}
          >
            {t('Velký demo model (104 tabulek)')}
          </button>
        </div>
        <p className="version">
          {t('verze {version}', { version: __APP_VERSION__ })} · © {__APP_YEAR__} {__APP_AUTHOR__} ·{' '}
          <a href={`${__APP_HOME__}/blob/main/LICENSE`} target="_blank" rel="noopener noreferrer">
            MIT License + Commons Clause
          </a>{' '}
          ·{' '}
          <a href={__APP_SUPPORT__} target="_blank" rel="noopener noreferrer">
            {t('Podpořit vývoj')}
          </a>
        </p>
      </div>
    </div>
  );
}
