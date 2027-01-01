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
    ?.setAttribute('content', theme === 'dark' ? '#141311' : '#f5f2ec');
  listeners.forEach((l) => l());
}

export function setTheme(theme: Theme, from?: { x: number; y: number }) {
  if (theme === currentTheme()) return;
  localStorage.setItem(KEY, theme);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return apply(theme);
  const root = document.documentElement;
  if (!document.startViewTransition) {
    // No view transitions: colours ease over instead of snapping.
    root.classList.add('theme-fade');
    apply(theme);
    setTimeout(() => root.classList.remove('theme-fade'), 450);
    return;
  }
  const x = from?.x ?? innerWidth / 2;
  const y = from?.y ?? innerHeight / 2;
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const t = document.startViewTransition(() => apply(theme));
  void t.ready.then(() =>
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 550, easing: 'cubic-bezier(.4, 0, .2, 1)', pseudoElement: '::view-transition-new(root)' },
    ),
  );
}

export const toggleTheme = (from?: { x: number; y: number }) =>
  setTheme(currentTheme() === 'dark' ? 'light' : 'dark', from);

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
