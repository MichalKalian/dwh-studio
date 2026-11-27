import { Component, type ReactNode } from 'react';
import { t } from '../core/i18n.ts';

/** Shows an unexpected error instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="welcome">
        <div className="card">
          <h1>{t('DWH Studio')}</h1>
          <p className="warning">{t('Aplikace narazila na neočekávanou chybu:')} {this.state.error.message}</p>
          <p className="hint">{t('Zkuste stránku obnovit. Neuložené změny v modelu se mohly ztratit.')}</p>
          <button className="primary" onClick={() => location.reload()}>
            {t('Obnovit')}
          </button>
        </div>
      </div>
    );
  }
}
