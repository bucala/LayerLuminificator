import { useTranslate } from '@ll/app';
import { useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function InstallButton() {
  const translate = useTranslate();
  const [deferred, setDeferred] = useState<InstallPromptEvent | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const offer = (event: Event) => {
      event.preventDefault();
      setFailed(false);
      setDeferred(event as InstallPromptEvent);
    };
    const installed = () => {
      setFailed(false);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', offer);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', offer);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  if (!deferred)
    return failed ? (
      <span role="status" className="max-w-32 text-xs text-ink-2">
        To install, use your browser menu.
      </span>
    ) : null;

  return (
    <button
      type="button"
      className="shrink-0 rounded-md border border-line px-2 py-1 text-xs text-ink-2 hover:bg-surface-1"
      onClick={() => {
        setDeferred(null);
        void deferred.prompt().catch(() => setFailed(true));
      }}
    >
      {translate('Nainštalovať aplikáciu', 'Install app')}
    </button>
  );
}
