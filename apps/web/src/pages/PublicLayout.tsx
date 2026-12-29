import { type ReactNode, useEffect, useState } from 'react';
import { useSettings } from '../session';
import { t } from '../strings';

export function PublicLayout({ children }: { children: ReactNode }) {
  const [large, setLarge] = useState(() => document.documentElement.classList.contains('large'));
  const { churchName } = useSettings();
  useEffect(() => void document.documentElement.classList.toggle('large', large), [large]);
  return (
    <main className="public">
      <div className="public-bar no-print">
        <span>{churchName}</span>
        <button className="link" aria-pressed={large} onClick={() => setLarge(!large)}>
          {large ? t.normalText : t.largerText}
        </button>
      </div>
      {children}
    </main>
  );
}
