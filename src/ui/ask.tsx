import { useState, useSyncExternalStore } from 'react';
import { Modal } from './Modal.tsx';
import { t } from '../core/i18n.ts';

/**
 * Questions and messages of the app in its own dialog instead of the browser's `confirm`,
 * `prompt` and `alert`: they look like the rest of the app, follow the dark theme and cannot be
 * switched off by the browser. Called from anywhere (`await ask.confirm(…)`); `AskHost`, mounted
 * once in `App`, shows them one after another.
 */

interface Options {
  /** Label of the confirming button; "OK" by default. */
  ok?: string;
  /** The confirmed action destroys something: the button is red. */
  danger?: boolean;
}

interface Request extends Options {
  kind: 'confirm' | 'alert' | 'prompt';
  message: string;
  /** Initial text of a prompt. */
  value?: string;
  /** Confirm: true/false. Prompt: the text, or undefined when cancelled. */
  resolve: (answer: boolean | string | undefined) => void;
}

let queue: Request[] = [];
const listeners = new Set<() => void>();
const publish = (next: Request[]) => {
  queue = next;
  listeners.forEach((l) => l());
};
const open = <T,>(request: Omit<Request, 'resolve'>) => new Promise<T>((resolve) => publish([...queue, { ...request, resolve: resolve as Request['resolve'] }]));

/** Options of a question before deleting something. */
export const DELETE: Options = { ok: 'Smazat', danger: true };

export const ask = {
  /** Asks a yes/no question; resolves to false when the dialog is dismissed. */
  confirm: (message: string, options: Options = {}) => open<boolean>({ kind: 'confirm', message, ...options }),
  /** Shows a message. */
  alert: (message: string) => open<void>({ kind: 'alert', message }),
  /** Asks for a text; resolves to undefined when cancelled. */
  prompt: (message: string, value = '') => open<string | undefined>({ kind: 'prompt', message, value }),
};

export function AskHost() {
  const requests = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => queue,
  );
  const request = requests[0];
  if (!request) return null;
  const answer = (value: boolean | string | undefined) => {
    publish(queue.filter((r) => r !== request));
    request.resolve(value);
  };
  return <AskDialog key={requests.length} request={request} answer={answer} />;
}

function AskDialog({ request, answer }: { request: Request; answer: (value: boolean | string | undefined) => void }) {
  const [text, setText] = useState(request.value ?? '');
  const dismissed = request.kind === 'confirm' ? false : undefined;
  return (
    <Modal onClose={() => answer(dismissed)}>
      <form
        className="ask-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          answer(request.kind === 'prompt' ? text : request.kind === 'confirm' ? true : undefined);
        }}
      >
        <p className="ask-message">{request.message}</p>
        {request.kind === 'prompt' && <input autoFocus value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} />}
        <div className="row modal-actions">
          <button type="submit" className={request.danger ? 'primary danger-fill' : 'primary'} autoFocus={request.kind !== 'prompt'}>
            {request.ok ?? 'OK'}
          </button>
          {request.kind !== 'alert' && (
            <button type="button" onClick={() => answer(dismissed)}>
              {t('Zrušit')}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
