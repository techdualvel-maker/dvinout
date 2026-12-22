/* eslint-disable react-refresh/only-export-components */
import { CheckCircle2, AlertCircle, X } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { Button, Modal } from './index';

const FeedbackContext = createContext(null);

// Toasts for results, and a confirm() that returns a promise, so actions read top to bottom:
//   if (!(await confirm({ title: 'Archive lead?' }))) return;
export function FeedbackProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const resolver = useRef(null);
  const nextId = useRef(1);

  const push = useCallback((kind, message) => {
    const id = nextId.current++;
    setToasts((list) => [...list, { id, kind, message }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), kind === 'error' ? 6000 : 3500);
  }, []);

  const confirm = useCallback((options) => {
    setDialog(options);
    return new Promise((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = (answer) => {
    resolver.current?.(answer);
    resolver.current = null;
    setDialog(null);
  };

  const value = useMemo(
    () => ({
      ok: (message) => push('ok', message),
      error: (error) => push('error', error?.message || String(error)),
      confirm,
    }),
    [push, confirm],
  );

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(380px,calc(100vw-32px))] flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto flex items-start gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3 text-[13.5px] shadow-[0_12px_40px_rgba(28,26,20,0.16)] animate-pop-in"
          >
            {t.kind === 'ok'
              ? <CheckCircle2 className="mt-0.5 size-4.5 shrink-0 text-ok" />
              : <AlertCircle className="mt-0.5 size-4.5 shrink-0 text-danger" />}
            <span className="min-w-0 flex-1 break-words">{t.message}</span>
            <button type="button" aria-label="Dismiss" className="text-muted hover:text-text"
              onClick={() => setToasts((list) => list.filter((x) => x.id !== t.id))}>
              <X className="size-4" />
            </button>
          </div>
        ))}
      </div>
      <Modal open={!!dialog} onClose={() => close(false)} title={dialog?.title} size="sm">
        {dialog?.body && <p className="leading-relaxed text-text-soft">{dialog.body}</p>}
        <div className="mt-5 flex justify-end gap-2.5">
          <Button onClick={() => close(false)}>{dialog?.cancelLabel || 'Cancel'}</Button>
          <Button variant={dialog?.danger ? 'dangerSolid' : 'gold'} onClick={() => close(true)}>
            {dialog?.confirmLabel || 'Confirm'}
          </Button>
        </div>
      </Modal>
    </FeedbackContext.Provider>
  );
}

export function useFeedback() {
  return useContext(FeedbackContext);
}
