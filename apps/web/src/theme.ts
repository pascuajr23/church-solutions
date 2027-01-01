/** Light or dark, remembered on this device; the first time it follows the device's own setting. */
export type Theme = 'light' | 'dark';
const KEY = 'theme';
const listeners = new Set<() => void>();

export const currentTheme = (): Theme =>
  document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#1c1b18' : '#f5f2ec');
  listeners.forEach((l) => l());
}

export function setTheme(theme: Theme) {
  if (theme === currentTheme()) return;
  localStorage.setItem(KEY, theme);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return apply(theme);
  // One soft crossfade of the whole page; without view transitions, the colours ease over instead.
  if (document.startViewTransition) return void document.startViewTransition(() => apply(theme));
  const root = document.documentElement;
  root.classList.add('theme-fade');
  apply(theme);
  setTimeout(() => root.classList.remove('theme-fade'), 450);
}

export const toggleTheme = () => setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
export function onThemeChange(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** Runs once at start: the saved theme, and T on any screen to switch. */
export function startTheme() {
  const saved = localStorage.getItem(KEY);
  apply(
    saved === 'dark' || saved === 'light'
      ? saved
      : matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light',
  );
  // A USB card scanner types fast, and a card can hold a T: switch only on a T pressed on its own.
  let last = 0;
  let pending: ReturnType<typeof setTimeout> | undefined;
  addEventListener('keydown', (e) => {
    const now = Date.now();
    const alone = now - last > 300;
    last = now;
    clearTimeout(pending);
    if (e.key !== 't' && e.key !== 'T') return;
    if (!alone || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
    pending = setTimeout(() => toggleTheme(), 150);
  });
}
