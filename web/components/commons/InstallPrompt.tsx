'use client';

import { useEffect, useState } from 'react';
import { useLocale } from './useCommons';

type Prompt = Event & { prompt: () => Promise<void> };

export function InstallPrompt() {
  const { t } = useLocale();
  const [event, setEvent] = useState<Prompt | null>(null);
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvent(e as Prompt);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);
  if (!event) return null;
  return (
    <button
      className="btn"
      type="button"
      style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 20 }}
      onClick={() => {
        void event.prompt();
        setEvent(null);
      }}
    >
      {t('pwa.install')}
    </button>
  );
}
